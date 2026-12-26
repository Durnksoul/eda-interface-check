import { readSignalLayout } from './signal-layout.mjs'
import { signalAnalysisFailure, simulateSignal } from './signal-channel.mjs'

// Read copper once per channel. Each mode still gets its own endpoint checks.
export async function prepareChannel(api, snapshot, candidate, modes, context = {}) {
  let layout, readError
  try {
    layout = await readSignalLayout(api, { ...snapshot, candidates: [candidate] }, candidate, context.geometry,
      { ...context, usbHigh: candidate.protocol === 'usb2' && modes.some(mode => mode.id === 'high') })
  } catch (error) { readError = error }
  return (mode, plot = false, models) => {
    try {
      if (readError) throw readError
      return simulateSignal(layout, candidate, mode, plot, models)
    } catch (error) {
      return signalAnalysisFailure(error, candidate, mode, snapshot.components, readError ? 'LAYOUT_READ' : 'SOLVER_ERROR')
    }
  }
}
