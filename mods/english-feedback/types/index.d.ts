/** Lines drawn in the band: one correction, then its explanation. */
export type Lines = string[]

declare module 'claude-code' {
  interface PluginState {
    'english-feedback': {
      /** The correction lines drawn above the prompt now; empty when hidden. */
      shown: Lines
      /** The latest correction-bearing review, kept so it can be recalled. */
      last: Lines
    }
  }
}
