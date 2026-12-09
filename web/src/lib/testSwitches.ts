/**
 * Switches for tracking down live-recording problems on a phone, set in the
 * address, for example https://baller-shots.vercel.app/?record=off
 *
 *   ?record=off   count makes but do not record the video
 *   ?count=off    record the video but do not run the model
 *   ?voice=off    no spoken "Go" or make numbers (beeps stay)
 *   ?backend=wasm   run the model on the CPU, even where the GPU is used normally
 *   ?backend=webgpu run the model on the GPU, even on iPhone (where it crashed
 *                   Safari on iOS 18.7; see engine/detector.ts)
 *   ?threads=N      give the CPU model N threads (1 to 8) instead of the default
 *
 * They can be combined: ?record=off&voice=off
 */
const q = new URLSearchParams(location.search)

export const switches = {
  record: q.get('record') !== 'off',
  count: q.get('count') !== 'off',
  voice: q.get('voice') !== 'off',
}

/** The switches that are off, for the screen and the trail, e.g. "record off". */
export const switchesOff: string[] = [
  !switches.record && 'record off',
  !switches.count && 'count off',
  !switches.voice && 'voice off',
  q.get('backend') === 'wasm' && 'cpu model',
  q.get('backend') === 'webgpu' && 'gpu model',
  q.get('threads') && `${q.get('threads')} threads`,
].filter((s): s is string => !!s)
