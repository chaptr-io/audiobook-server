package com.audiobookserver.app.media

enum class MediaButtonAction {
    TOGGLE_PLAY_PAUSE,
    RESUME_AND_REWIND,
}

class MediaButtonDoubleTapDetector(private val windowMs: Long = 500L) {
    private var lastTapMs: Long? = null
    private var lastTapWasPlaying: Boolean = false

    fun onPlayPauseTap(nowMs: Long, wasPlaying: Boolean): MediaButtonAction {
        val prevMs = lastTapMs
        if (prevMs != null && nowMs - prevMs <= windowMs && lastTapWasPlaying) {
            reset()
            return MediaButtonAction.RESUME_AND_REWIND
        }
        lastTapMs = nowMs
        lastTapWasPlaying = wasPlaying
        return MediaButtonAction.TOGGLE_PLAY_PAUSE
    }

    fun reset() {
        lastTapMs = null
        lastTapWasPlaying = false
    }
}
