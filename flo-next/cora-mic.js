// Only runs on an explicitly opened AudioContext. Batch ~50 ms to the page.
// The recording never enters an object URL, a file or the service worker cache.
class CoraCapture extends AudioWorkletProcessor {
 constructor() {
  super();
  this.frame = new Float32Array(Math.round(sampleRate / 20));
  this.offset = 0;
 }
 process(inputs) {
  const samples = inputs[0]?.[0];
  if (samples) for (const value of samples) {
   this.frame[this.offset++] = value;
   if (this.offset === this.frame.length) {
    this.port.postMessage(this.frame);
    this.offset = 0;
   }
  }
  return true;
 }
}
registerProcessor("cora-capture", CoraCapture);
