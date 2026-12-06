// Screen wake lock. Keeps the screen on while playing, so iOS does not dim
// and lock it while the player thinks. Released at pause and game over, so
// an idle game never keeps the screen awake. If the lock is unsupported or
// refused (Low Power Mode, for example), the game plays on without it.
// Moved verbatim out of script.js; behavior is unchanged.

export function createWakeLock() {
  let wakeLockWanted = false
  /** @type {WakeLockSentinel | null} */
  let wakeLock = null

  /** @param {boolean} wanted */
  function setWakeLock(wanted) {
    if (wanted === wakeLockWanted || !('wakeLock' in navigator)) return
    wakeLockWanted = wanted
    if (wanted) {
      void requestWakeLock()
      return
    }
    // Forgotten before it is let go, so its release does not ask again.
    const lock = wakeLock
    wakeLock = null
    void lock?.release()
  }

  function requestWakeLock() {
    return navigator.wakeLock.request('screen').then(
      (sentinel) => {
        // Play may have stopped, or a newer request won, while this one waited.
        if (!wakeLockWanted || wakeLock) {
          void sentinel.release()
          return
        }
        wakeLock = sentinel
        // The system can take the lock back during play (when the battery runs
        // low, for example), so ask for it again.
        sentinel.addEventListener('release', () => {
          if (wakeLock !== sentinel) return
          wakeLock = null
          void requestWakeLock()
        })
        return null
      },
      () => {}
    )
  }

  return { setWakeLock }
}
