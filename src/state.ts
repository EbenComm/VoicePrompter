import { AppState } from './types';

export const state: AppState = {
    scriptWords: [],
    currentIndex: 0,
    recognition: null,
    isListening: false,
    isMirrored: false,
    isMirroredH: false,
    isScreenRotated: false,
    selectedLanguage: 'en-GB', // Target language for SpeechRecognition
    languageSetting: 'auto', // User's dropdown preference
    detectedLanguage: null,
    config: {
        fontSize: 40,
        lineHeight: 1.0,
        margin: 0,
        textColor: '#ffffff',
        bgColor: '#000000',
        textAlign: 'left',
        textDirection: 'ltr',
        showStopIcon: false,
        preserveFormatting: true,
        voiceCommandsEnabled: false,
        paragraphSpacing: 0.5,
        smoothAnimations: false,
        highlightActiveWord: true,
        activeLinePosition: 15, // Near the top, close to the webcam (interview edition)
        lookaheadWords: 6, // Default lookahead
        dockOpacity: 50, // Default dock opacity (50%)
        fontFamily: 'mono', // Default font
        scrollingMode: 'voice',
        scrollSpeed: 3.5,
        soundSensitivity: 0.75
    },
    // Video recording state
    isVideoMode: false,
    videoLayoutMode: 'overlay',
    facingMode: 'user',
    isRecording: false,
    mediaRecorder: null,
    mediaStream: null,
    recordedChunks: [],
    googleDocUrl: null,
    selectedVideoDeviceId: null,
    selectedAudioDeviceId: null,
    sections: [],
    sectionTimes: [],
    interview: {
        targetMinutes: 3,
        focusMode: false,
        fuzzyMatching: true,
        splitLevel: 'auto',
        stripMode: 'auto',
        stripFontSize: 28,
        stripMargin: 0,
        showTimer: true,
        videoView: 'overlay',
        videoViewStrip: 'background',
        videoTint: 55
    }
};
