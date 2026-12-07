// Passes microphone samples from the audio thread to the page for the Gemini Live conversation.
class Capture extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) this.port.postMessage(ch.slice(0));
    return true;
  }
}
registerProcessor('canvai-capture', Capture);
