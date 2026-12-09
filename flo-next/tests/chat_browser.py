"""Mobile chat regressions. Install Python Playwright and its WebKit browser, then
run python flo-next/tests/chat_browser.py. All backend traffic is simulated.
"""

import argparse
import asyncio
from datetime import datetime, timezone
from pathlib import Path
from uuid import UUID

from playwright.async_api import async_playwright, expect


APP = "http://localhost:4173/flow-demo/"
REPO = Path(__file__).resolve().parents[2]
ACCOUNT = "bdac3402-0740-4994-8997-6c8621fb9c00"


class Backend:
    def __init__(self):
        self.jobs = {}
        self.submissions = []
        self.seen = []
        self.complete = set()
        self.reject_once = True

    async def serve(self, route):
        request = route.request
        data = request.post_data_json or {}
        action = data.get("action")
        turn = data.get("turnId")
        payload = {}
        status = 200
        if request.method == "OPTIONS":
            pass
        elif "/auth/v1/token" in request.url:
            payload = {"access_token": "fixture", "refresh_token": "fixture",
                       "expires_in": 3600, "user": {"id": ACCOUNT}}
        elif action == "submit":
            self.submissions.append(data)
            if data["question"] == "Busy server" and self.reject_once:
                self.reject_once = False
                status, payload = 409, {"error": "Busy"}
            else:
                self.jobs[turn] = data["question"]
                if data["question"] == "Uncertain receipt":
                    # The worker accepted the turn; the HTTP response never arrived.
                    await route.abort("failed")
                    return
                status, payload = 202, {"turnId": turn, "state": "queued"}
        elif action == "status":
            if turn in self.complete:
                result = {"answer": "Reply to " + self.jobs[turn]}
                if self.jobs[turn] == "School schedule":
                    result["sources"] = [{"tool": "email_review", "offeredDocument": "a" * 64}]
                payload = {"turnId": turn, "state": "complete", "result": result}
            elif turn in self.jobs:
                payload = {"turnId": turn, "state": "running"}
            else:
                status = 404
        elif action == "acknowledge":
            if turn not in self.seen:
                self.seen.append(turn)
            payload = {"acknowledged": True}
        elif request.url.endswith("/flo_next_earlier_messages"):
            older = self.seen[:self.seen.index(data["p_before"])]
            rows = [] if data["p_probe"] else [{
                "turnId": k, "question": self.jobs[k], "reactions": {"user": "❤️"},
                "attachments": [{"id": "fc96f06f-ef4b-4bfc-9662-e0454f900133", "mime": "application/pdf",
                                 "name": "Earlier schedule.pdf", "size": 1400}],
                "result": {"answer": "Acknowledged", "drafts": [{"body": "Old draft", "title": "Invitation"}],
                           "reaction": {"author": "flo", "target": "user", "turnId": k, "emoji": "👍"}},
            } for k in older[-12:]]
            payload = {"turns": rows, "hasMore": bool(older) if data["p_probe"] else len(older) > 12}
        elif action == "history":
            payload = {"turns": [
                {"turnId": k, "question": self.jobs[k], "result": {"answer": "Reply to " + self.jobs[k]}}
                for k in self.seen[-4:]
            ]}
        elif "morning_brief" in request.url:
            payload = [{"job_id": "7d01e442-9629-4085-9b58-58e9f91cfa1b", "state": "prepared",
                        "run_at": datetime.now(timezone.utc).isoformat(),
                        "result": {"answer": "Your morning fixture is ready."}}]
        elif "reminders" in request.url:
            payload = {"reminders": []}
        await route.fulfill(status=status, json=payload, headers={
            "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*",
            "Access-Control-Allow-Methods": "POST, OPTIONS",
        })


async def eventually(predicate):
    async with asyncio.timeout(12):
        while not predicate():
            await asyncio.sleep(0.03)


async def run(browser, device):
    ctx = await browser.new_context(**device, service_workers="block")
    page = await ctx.new_page()
    backend = Backend()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))

    async def route_all(route):
        url = route.request.url
        if url.startswith(APP):
            relative = url[len(APP):].split("?", 1)[0]
            file = REPO / (relative + "index.html" if relative.endswith("/") else relative)
            if file.is_file() and file.resolve().is_relative_to(REPO):
                await route.fulfill(path=file)
            else:
                await route.fulfill(status=404, body="")
        elif ".supabase.co/" in url:
            await backend.serve(route)
        else:
            await route.abort()

    await ctx.route("**/*", route_all)
    field = page.locator("#question")

    async def login():
        await page.locator("#email").fill("fixture@example.invalid")
        await page.locator("#password").fill("synthetic")
        await page.locator("#signin").click()
        await page.locator("[data-flo-tab=ask]").click()

    async def send(message, soft=False):
        await field.fill(message)
        if soft:
            await field.evaluate("""el => el.dispatchEvent(new InputEvent('beforeinput',
                {inputType:'insertParagraph', cancelable:true, bubbles:true}))""")
        else:
            await field.press("Enter")
        await expect(field).to_have_value("")

    async def wait_for_submission(question):
        await eventually(lambda: any(s["question"] == question for s in backend.submissions))
        return next(s["turnId"] for s in backend.submissions if s["question"] == question)

    async def wait_for_ack(turn):
        await eventually(lambda: turn in backend.seen)

    try:
        await page.goto(APP + "flo-next/?home=2")
        await login()
        await page.locator("[data-flo-tab=today]").click()
        await expect(page.locator("#briefBody")).to_have_text("Your morning fixture is ready.")
        await page.locator("#discussBrief").click()
        await expect(page.locator("#quotedText")).to_contain_text("Your morning fixture")
        await expect(page.locator("#messages .bubble")).to_have_count(0)
        await page.locator("#quotedBar button").click()
        # Exercise the input path with a long thread. Draft storage should be
        # deferred during a burst of typing and flushed immediately on blur.
        stats = await field.evaluate("""field => {
          const thread=document.getElementById('messages'),rows=[];
          for(let i=0;i<200;i++){
            const p=document.createElement('div');p.className='bubble';p.textContent='Earlier message '+i;
            rows.push(p);
          }
          thread.append(...rows);
          let writes=0, reads=0;
          const put=Storage.prototype.setItem,get=Storage.prototype.getItem;
          Storage.prototype.setItem=function(...args){writes++;return put.apply(this,args)};
          Storage.prototype.getItem=function(...args){reads++;return get.apply(this,args)};
          try {
            field.focus();writes=0;reads=0;
            for(const ch of 'Morning thoughts'){field.value+=ch;field.dispatchEvent(new Event('input'))}
            const keys=[reads,writes];
            field.blur();
            const draft=JSON.parse(get.call(sessionStorage,'flo-chat-session:'+session.user.id)).draft;
            return {keys,draft};
          } finally {
            Storage.prototype.getItem=get;Storage.prototype.setItem=put;
            rows.forEach(p=>p.remove());
          }
        }""")
        assert stats == {"keys": [0, 0], "draft": "Morning thoughts"}, stats
        # Standalone iOS can pan and shrink its visual viewport independently
        # of the layout viewport. Exercise those coordinates without a real IME.
        await field.focus()
        rects = await field.evaluate("""async field => {
          const vv=window.visualViewport,main=document.querySelector('main');
          const frame=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
          const initial=getComputedStyle(main).position,out=[],originalHeight=Object.getOwnPropertyDescriptor(window,'innerHeight');
          try {
            for(const [top,height] of [[0,490],[160,402],[160,0],[76,450],[0,innerHeight]]){
              if(height)Object.defineProperty(window,'innerHeight',{configurable:true,value:height});
              Object.defineProperties(vv,{pageTop:{configurable:true,value:top},
                height:{configurable:true,value:height}});
              vv.dispatchEvent(new Event('resize'));vv.dispatchEvent(new Event('scroll'));
              await frame();
              const box=main.getBoundingClientRect(),header=document.querySelector('.chat-bar').getBoundingClientRect();
              const input=field.getBoundingClientRect();
              out.push({same:getComputedStyle(main).position===initial, height:box.height, top:box.top+scrollY,
                inside:input.bottom<=box.bottom+1 && input.top>=box.top-1,
                headerVisible:header.height>0, tabsVisible:!!document.querySelector('#floNav').offsetHeight,
                focused:document.activeElement===field});
            }
            return out;
          } finally {
            Object.defineProperty(window,'innerHeight',originalHeight);
            delete vv.pageTop;delete vv.height;vv.dispatchEvent(new Event('resize'));await frame();
          }
        }""")
        assert all(row["same"] and row["inside"] and row["focused"] for row in rects), rects
        assert all(not r["tabsVisible"] and not r["headerVisible"] for r in rects[:-1]), rects
        assert rects[-1]["tabsVisible"] and rects[-1]["headerVisible"], rects
        assert abs(rects[1]["top"]-160)<2 and abs(rects[1]["height"]-402)<2, rects
        assert rects[1]["height"] == rects[2]["height"], rects
        await send("Uncertain receipt")
        original = await wait_for_submission("Uncertain receipt")
        await page.reload()
        backend.complete.add(original)
        await login()
        await wait_for_ack(original)
        await expect(page.locator(".bubble.me")).to_have_count(1)
        await expect(page.locator(".bubble:not(.me)")).to_have_count(1)
        assert len(backend.submissions) == 1

        await send("School schedule")
        first = await wait_for_submission("School schedule")
        await send("Yes", soft=True)
        await send("Third grade only")
        await expect(page.locator(".bubble.me")).to_have_count(4)
        assert len(backend.submissions) == 2
        backend.complete.add(first)
        await wait_for_ack(first)
        await expect(page.locator("#check")).to_have_text("Send this message")
        assert len(backend.submissions) == 2
        await page.locator("#check").click()
        second = await wait_for_submission("Yes")
        assert backend.submissions[-1]["historyRefs"][-1] == first
        backend.complete.add(second)
        await wait_for_ack(second)
        await expect(page.locator("#check")).to_have_text("Send this message")
        await page.locator("#check").click()
        third = await wait_for_submission("Third grade only")
        assert backend.submissions[-1]["historyRefs"][-1] == second
        backend.complete.add(third)
        await wait_for_ack(third)

        await send("Busy server")
        rejected = await wait_for_submission("Busy server")
        await expect(page.locator("#check")).to_have_text("Retry send")
        await field.fill("A draft\nfor later")
        await page.reload()
        await login()
        await expect(field).to_have_value("A draft\nfor later")
        await expect(page.locator("#check")).to_have_text("Retry send")
        await page.locator("#check").click()
        await eventually(lambda: rejected in backend.jobs)
        assert backend.submissions[-1]["turnId"] == rejected
        await expect(field).to_have_value("A draft\nfor later")
        backend.complete.add(rejected)
        await wait_for_ack(rejected)
        await expect(page.locator(f'.bubble.me[data-turn-id="{rejected}"]')).to_have_count(1)
        assert len({UUID(k) for k in backend.jobs}) == 5
        assert len(backend.submissions) == 6
        await page.reload()
        await login()
        await expect(page.locator(".me")).to_have_count(4)
        await page.get_by_role("button", name="Earlier messages", exact=True).click()
        restored = page.locator(f'.bubble.me[data-turn-id="{original}"]')
        await expect(restored).to_have_count(1)
        await expect(restored.locator("[data-author]")).to_have_count(2)
        await expect(restored.get_by_role("button", name="Preview Earlier schedule.pdf")).to_have_count(1)
        await expect(page.locator(".draft-card textarea")).to_have_value("Old draft")
        await expect(page.locator("#earlierMessages")).to_have_count(0)
        await send("After looking back")
        await wait_for_submission("After looking back")
        assert backend.submissions[-1]["historyRefs"] == [first, second, third, rejected]
        assert not errors, errors
    finally:
        await ctx.close()


async def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--browser", choices=["webkit", "chromium"], default="webkit")
    parser.add_argument("--executable-path")
    args = parser.parse_args()
    async with async_playwright() as playwright:
        browser = await getattr(playwright, args.browser).launch(executable_path=args.executable_path)
        try:
            await run(browser, playwright.devices["iPhone 14"])
        finally:
            await browser.close()
    print("Passed mobile chat queue, recovery, contextual approval, retry, and earlier-history checks.")


if __name__ == "__main__":
    asyncio.run(main())
