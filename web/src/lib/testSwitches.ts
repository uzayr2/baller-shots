/**
 * Switches for tracking down live-recording problems on a phone, set in the
 * address, for example https://baller-shots.vercel.app/?record=off
 *
 *   ?record=off   count makes but do not record the video
 *   ?count=off    record the video but do not run the model
 *   ?voice=off    no spoken "Go" or make numbers (beeps stay)
 *   ?backend=wasm run the model on the CPU instead of the GPU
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
].filter((s): s is string => !!s)
