"""Mobile media/reactions regressions through Today → Ask Flo. The transport,
model outcomes and sign-in are fixtures; binary file contents are verified.
Uses the same Playwright setup as chat_browser.py and only synthetic files.
"""
import argparse
import asyncio
import re
import time
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from email import policy
from email.parser import BytesParser
from pathlib import Path

from playwright.async_api import async_playwright, expect

from chat_browser import REPO, Backend, eventually


FIXTURES = Path(__file__).resolve().parent / "fixtures"
FLYER = FIXTURES / "sample-flyer.png"
SCHEDULE = FIXTURES / "sample-school.pdf"
CORS = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "GET,POST,OPTIONS",
}


class MediaServer(Backend):
    def __init__(self):
        super().__init__()
        self.media = {}
        self.results = {}
        self.reactions = {}
        self.reads = []
        self.submit_media = {}
        self.interrupt_upload = False
        self.upload_keys = []
        self.errors = []
        self.read_started = threading.Event()
        self.allow_read = threading.Event()
        self.allow_read.set()
        self.second_account = False

    def attachments(self, turn):
        return [dict(id=id, name=name, mime=mime, size=len(content))
                for (tid, id), (name, mime, content) in self.media.items()
                if turn == tid and id in self.submit_media.get(turn, [])]

    def media_http(self):
        # WebKit's protocol omits file bytes from intercepted multipart requests.
        # Send the real XHR to a loopback listener so both engines exercise the wire.
        fixture = self
        class Http(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def respond(self, status, data=b"", content_type="application/json"):
                self.send_response(status)
                for key, value in CORS.items():
                    self.send_header(key, value)
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def do_OPTIONS(self):
                self.respond(204)

            def do_POST(self):
                try:
                    raw = self.rfile.read(int(self.headers["Content-Length"]))
                    if "multipart/form-data" in self.headers["Content-Type"]:
                        head = ("Content-Type: " + self.headers["Content-Type"] + "\r\n\r\n").encode()
                        parts = {p.get_param("name", header="content-disposition"): p
                                 for p in BytesParser(policy=policy.default).parsebytes(head + raw).iter_parts()}
                        turn, id = [parts[k].get_content() for k in ("turnId", "id")]
                        file = parts["file"]
                        key = (turn, id)
                        received = (file.get_filename(), file.get_content_type(), file.get_payload(decode=True))
                        fixture.upload_keys.append(key)
                        if key in fixture.media:
                            assert fixture.media[key] == received
                        fixture.media[key] = received
                        if fixture.interrupt_upload:
                            fixture.interrupt_upload = False
                            self.close_connection = True
                            return
                        data = dict(id=id, name=received[0], mime=received[1], size=len(received[2]))
                    else:
                        body = json.loads(raw)
                        turn = body["turnId"]
                        if body["action"] == "read":
                            key = (turn, body["id"])
                            name, mime, content = fixture.media[key]
                            fixture.reads.append(key)
                            fixture.read_started.set()
                            fixture.allow_read.wait(5)
                            try:
                                return self.respond(200, content, mime)
                            except (BrokenPipeError, ConnectionResetError):
                                if not fixture.second_account:
                                    raise
                                # Signing out cancels the first account's held thumbnail.
                                return
                        data = {"attachments": fixture.attachments(turn)}
                    self.respond(200, json.dumps(data).encode())
                except Exception as exc:
                    fixture.errors.append(repr(exc))
                    self.respond(500)

        return ThreadingHTTPServer(("127.0.0.1", 0), Http)

    async def serve(self, route):
        req = route.request
        if req.method == "OPTIONS":
            return await route.fulfill(status=204, headers=CORS)
        try:
            body = req.post_data_json or {}
            action, turn = body.get("action"), body.get("turnId")
            if self.second_account and "/auth/v1/token" in req.url:
                data = {"access_token": "second", "refresh_token": "second", "expires_in": 3600,
                        "user": {"id": "560e87bb-31d1-4613-8482-ca18ba69d701"}}
            elif self.second_account and action == "history":
                data = {"turns": []}
            elif req.url.endswith("flo_next_set_chat_reaction"):
                targets = self.reactions.setdefault(body["p_turn"], {})
                if body["p_emoji"]:
                    targets[body["p_target"]] = body["p_emoji"]
                else:
                    targets.pop(body["p_target"], None)
                data = True
            elif req.url.endswith("flo_next_get_chat_reactions"):
                data = {tid: self.reactions[tid] for tid in body["p_turns"] if tid in self.reactions}
            elif action == "submit":
                self.submit_media[turn] = body.get("attachmentIds", [])
                assert all((turn, id) in self.media for id in self.submit_media[turn])
                return await super().serve(route)
            elif action == "history":
                data = {"turns": [
                    dict(turnId=k, question=self.jobs[k], result=self.results[k],
                         attachments=self.attachments(k))
                    for k in self.seen[-4:]
                ]}
            elif action == "status" and turn in self.results:
                data = dict(turnId=turn, state="complete", result=self.results[turn],
                            attachments=self.attachments(turn))
            else:
                return await super().serve(route)
            return await route.fulfill(json=data, headers=CORS)
        except Exception as exc:
            self.errors.append(repr(exc))
            return await route.fulfill(status=500, json={"error": "Test transport"}, headers=CORS)


async def run(browser, device, shots):
    ctx = await browser.new_context(**device, service_workers="block")
    page = await ctx.new_page()
    server = MediaServer()
    http = server.media_http()
    listener = threading.Thread(target=http.serve_forever, daemon=True)
    listener.start()
    media_origin = f"http://127.0.0.1:{http.server_port}"
    app = media_origin + "/flow-demo/"
    page.on("pageerror", lambda error: server.errors.append(str(error)))

    async def route_all(route):
        url = route.request.url
        if url.startswith(app):
            rel = url[len(app):].split("?", 1)[0]
            path = REPO / (rel + "index.html" if rel.endswith("/") else rel)
            if path.is_file() and path.resolve().is_relative_to(REPO):
                if path == REPO / "flo-next/index.html":
                    html = path.read_text().replace("connect-src ", "connect-src " + media_origin + " ", 1)
                    html = html.replace('endpoint:BASE+"/functions/v1/flo-next-media"',
                                        f'endpoint:"{media_origin}/flo-next-media"')
                    return await route.fulfill(body=html, content_type="text/html")
                return await route.fulfill(path=path)
            return await route.fulfill(status=404, body="")
        if ".supabase.co/" in url:
            return await server.serve(route)
        return await route.abort()

    await ctx.route(app + "**", route_all)
    await ctx.route(re.compile(r"^https://[^/]+\.supabase\.co/"), route_all)
    field = page.locator("#question")

    async def login(tab=True):
        await page.locator("#email").fill("synthetic@example.invalid")
        await page.locator("#password").fill("fixture")
        await page.locator("#signin").click()
        if tab:
            await page.locator("[data-flo-tab=ask]").click()

    async def attach(label, items):
        await page.get_by_role("button", name="Add photos or files").click()
        async with page.expect_file_chooser() as picker:
            await page.get_by_role("button", name=label, exact=True).click()
        await (await picker.value).set_files(items)

    async def wait_turn(q):
        try:
            await eventually(lambda: q in server.jobs.values())
        except TimeoutError as exc:
            raise AssertionError((await page.locator("#status").inner_text(), server.errors, server.upload_keys)) from exc
        return next(k for k, v in server.jobs.items() if v == q)

    async def complete(q, answer, reaction=False):
        tid = await wait_turn(q)
        server.results[tid] = {"answer": answer}
        if reaction:
            server.results[tid]["reaction"] = {"author": "flo", "target": "user", "turnId": tid, "emoji": "👍"}
        await eventually(lambda: tid in server.seen)
        return tid

    async def shoot(name):
        if shots:
            await page.screenshot(path=shots / name, scale="css")

    try:
        await page.goto(app + "flo-next/?home=2")
        await login()
        await expect(page.locator("#send")).to_be_disabled()
        await field.fill("ab")
        await field.evaluate("el=>el.setSelectionRange(1,1)")
        await page.locator("#emojiToggle").tap()
        await page.get_by_role("button", name="Family", exact=True).tap()
        await expect(field).to_have_value("a👨‍👩‍👦b")
        await expect(field).to_be_focused()
        await field.fill("What time does this start? ")
        discarded = {"name": "extra.png", "mimeType": "image/png", "buffer": FLYER.read_bytes()}
        await attach("Photo Library", [dict(discarded, name=FLYER.name), discarded])
        try:
            await expect(page.locator("#mediaTray .media-tile")).to_have_count(2)
        except AssertionError as exc:
            raise AssertionError((await page.locator("#mediaIssues").inner_text(), server.errors)) from exc
        await page.get_by_role("button", name="Remove extra.png").click()
        await expect(page.locator("#mediaTray .media-tile")).to_have_count(1)
        emoji = "👨‍👩‍👧‍👦👍🏽"
        await field.press("End")
        await page.keyboard.insert_text(emoji)
        caption = "What time does this start? " + emoji
        await expect(field).to_have_value(caption)
        await shoot("attachment.png")
        server.interrupt_upload = True
        await field.press("Enter")
        await expect(page.locator("#messages .bubble.me")).to_have_count(1)
        await expect(field).to_have_value("")
        await expect(page.locator("#check")).to_be_visible(timeout=10000)
        await page.locator("#check").click()
        photo = await wait_turn(caption)
        assert len(server.upload_keys) == 2 and len(set(server.upload_keys)) == 1
        photo_bytes = server.media[server.upload_keys[0]][2]
        assert photo_bytes == FLYER.read_bytes(), (len(photo_bytes), len(FLYER.read_bytes()), photo_bytes[:16])
        assert len(server.submit_media[photo]) == 1 and len(server.submissions) == 1
        await complete(caption, "The open house starts at **4:37 p.m.** in Juniper.")
        await expect(page.locator("#messages .bubble.me")).to_have_count(1)
        await page.get_by_role("button", name="Preview sample-flyer.png").click()
        await expect(page.locator("#mediaPreview img")).to_be_visible()
        await page.locator("#closeMediaPreview").click()

        await attach("Choose File", str(SCHEDULE))
        await expect(page.locator("#mediaTray .file-tile")).to_have_count(1)
        ask_pdf = "Which dates apply to third grade?"
        await field.fill(ask_pdf)
        await page.locator("#send").click()
        pdf = await complete(ask_pdf, "Third grade has a concert Wednesday at 11:15 a.m.")
        assert server.media[(pdf, server.submit_media[pdf][0])][2] == SCHEDULE.read_bytes()
        await field.fill("What about Friday?")
        await field.press("Enter")
        friday = await complete("What about Friday?", "Robotics starts at **9:47 a.m.** on Friday.")
        assert pdf in next(x for x in server.submissions if x["turnId"] == friday)["historyRefs"]
        await page.reload()
        await login()
        await expect(page.get_by_role("button", name="Preview sample-school.pdf")).to_be_visible()
        await page.get_by_role("button", name="Preview sample-school.pdf").click()
        await expect(page.get_by_role("link", name="Open PDF")).to_have_attribute("href", re.compile("^blob:"))
        assert (pdf, server.submit_media[pdf][0]) in server.reads
        await page.locator("#closeMediaPreview").click()
        await expect(page.locator(".bubble.me")).to_have_count(3)

        q = "Perfect, thanks."
        await field.fill(q)
        await field.press("Enter")
        ack = await complete(q, "Flo reacted 👍 to your message.", True)
        ack_bubble = page.locator(f'.bubble.me[data-turn-id="{ack}"]')
        await expect(ack_bubble).to_contain_text("👍")
        await expect(page.locator(f'.bubble:not(.me)[data-turn-id="{ack}"]')).to_have_count(0)
        assert len(server.submissions) == 4

        async def react(symbol):
            await ack_bubble.locator(".message-body").tap()
            await expect(page.locator("#messageActions")).to_be_visible()
            await page.locator("#emojiChoices button").filter(has_text=symbol).tap()

        await react("❤️")
        await eventually(lambda: server.reactions.get(ack, {}).get("user") == "❤️")
        await react("😮")
        await eventually(lambda: server.reactions.get(ack, {}).get("user") == "😮")
        await expect(ack_bubble.locator(".reaction")).to_have_count(2)
        # Remote reaction author must restore even with no reaction preferences on this device.
        await page.evaluate("Object.keys(localStorage).filter(k=>k.startsWith('flo-message-reactions:')).forEach(k=>localStorage.removeItem(k))")
        await page.reload()
        await login()
        await expect(ack_bubble.locator(".reaction[data-author=user]")).to_have_text("😮")
        await expect(ack_bubble.locator(".reaction[data-author=flo]")).to_have_text("👍")
        await react("😮")
        await eventually(lambda: "user" not in server.reactions[ack])
        await expect(ack_bubble.locator(".reaction")).to_have_count(1)

        # The same opaque launch URL the SW uses when there is no open client.
        await page.locator(".sent-media img").first.scroll_into_view_if_needed()
        await expect(page.locator(".sent-media img").first).to_have_js_property("naturalWidth", 620)
        at_ms = int(time.time() * 1000)
        await page.goto(f"{app}flo-next/?open=ask&turn={friday}&at={at_ms}")
        await login(tab=False)
        await expect(page.locator("#chat")).to_be_visible()
        await expect(page.locator(f'.bubble:not(.me)[data-turn-id="{friday}"]')).to_have_count(1)
        assert len(server.submissions) == 4

        # Release a former account's private thumbnail response after sign-out.
        # Finish the previous receipt’s image decode before starting a fresh, blocked read.
        await page.locator(".sent-media img").first.scroll_into_view_if_needed()
        await expect(page.locator(".sent-media img").first).to_have_js_property("naturalWidth", 620)
        server.read_started.clear()
        server.allow_read.clear()
        await page.reload()
        await login()
        await page.locator(".sent-media img").first.scroll_into_view_if_needed()
        await eventually(server.read_started.is_set)
        await field.fill("private unsent draft")
        await page.locator("#chatSettings").click()
        await page.locator("#logout").click()
        server.second_account = True
        await login()
        server.allow_read.set()
        await page.wait_for_timeout(100)
        await expect(page.locator("#mediaTray .media-tile, #messages .sent-media, #mediaPreview[open]")).to_have_count(0)
        await expect(field).to_have_value("")
        await expect(page.locator('#messages .bubble')).to_have_count(0)
        assert not server.errors, server.errors
        return (len(server.submissions), len(server.media))
    finally:
        await ctx.close()
        await asyncio.to_thread(http.shutdown)
        http.server_close()


async def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--browser", choices=["webkit", "chromium"], default="webkit")
    parser.add_argument("--executable-path")
    parser.add_argument("--screenshots", type=Path)
    args = parser.parse_args()
    async with async_playwright() as driver:
        browser = await getattr(driver, args.browser).launch(executable_path=args.executable_path)
        try:
            result = await run(browser, driver.devices["iPhone 14"], args.screenshots)
        finally:
            await browser.close()
    print(f"Verified {result[0]} submissions, {result[1]} files, reopening and reaction-only completion.")


if __name__ == "__main__":
    asyncio.run(main())
