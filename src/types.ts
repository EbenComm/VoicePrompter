export type VideoLayoutMode = 'overlay' | 'background' | 'split';
export type ScrollingMode = 'voice' | 'sound' | 'constant';

export interface ScriptWord {
    word: string;
    clean: string;
    parts?: string[];       // pieces of a hyphenated or slashed word ("data-protection" → data, protection)
    element: HTMLElement | null;
    skip: boolean;
    isStop: boolean;
    isBreak?: boolean;
    section?: number;       // index into state.sections
    isHeading?: boolean;    // heading line (shown, never spoken)
    headingLevel?: number;  // 1 = section title, 2 = sub-heading
    cue?: string;           // on the first word of a slide cue: "Slide 2 – Risks" (brackets removed)
    inCue?: boolean;        // part of a slide cue, or the line break straight after one
    isLead?: boolean;       // heading that comes before any spoken words of its answer
}

export interface ScriptSection {
    title: string;
    start: number;          // first word index (inclusive)
    end: number;            // last word index (inclusive)
    targetSec: number;      // target length in seconds
    speakable: number;      // count of words that are read aloud
}

export interface InterviewSettings {
    targetMinutes: number;      // default target per answer
    focusMode: boolean;         // show one answer at a time
    fuzzyMatching: boolean;     // tolerant word matching
    splitLevel: 'auto' | '1' | '2' | '3';
    stripMode: 'auto' | 'on' | 'off';
    stripFontSize: number;      // text size used in strip mode
    stripMargin: number;        // side margins (%) used in strip mode
    showTimer: boolean;         // timer and pace in the answer bar
    videoView: VideoLayoutMode;      // last camera view used in the app window
    videoViewStrip: VideoLayoutMode; // same, for the floating strip
    videoTint: number;               // % of background colour between the camera and the words
}

export interface AppConfig {
    fontSize: number;
    lineHeight: number;
    margin: number;
    textColor: string;
    bgColor: string;
    textAlign: 'left' | 'center' | 'right';
    textDirection: 'ltr' | 'rtl';
    showStopIcon: boolean;
    preserveFormatting: boolean;
    voiceCommandsEnabled: boolean;
    paragraphSpacing: number;
    smoothAnimations: boolean;
    highlightActiveWord: boolean;
    activeLinePosition: number; // 0 to 100 (percentage from top)
    lookaheadWords: number; // 1-10 words to look ahead
    dockOpacity: number; // 0-100 opacity of dock while recording
    fontFamily: string; // Font family for the script
    scrollingMode: ScrollingMode;
    scrollSpeed: number; // Words per second
    soundSensitivity: number; // 0 to 1
}

export interface AppState {
    isListening: boolean;
    scriptWords: ScriptWord[];
    currentIndex: number;
    recognition: any; // Using any for SpeechRecognition as it's experimental
    isMirrored: boolean;
    isMirroredH: boolean;
    isScreenRotated: boolean;
    selectedLanguage: string;
    languageSetting: string;
    detectedLanguage: string | null;
    config: AppConfig;
    // Video recording state
    isVideoMode: boolean;
    videoLayoutMode: VideoLayoutMode;
    facingMode: 'user' | 'environment';
    isRecording: boolean;
    mediaRecorder: MediaRecorder | null;
    mediaStream: MediaStream | null;
    recordedChunks: Blob[];
    googleDocUrl: string | null;
    selectedVideoDeviceId: string | null;
    selectedAudioDeviceId: string | null;
    sections: ScriptSection[];
    sectionTimes: number[];     // ms spent per section
    interview: InterviewSettings;
}

export interface HistoryItem {
    id: number;
    text: string;
    preview: string;
    date: string;
    tag?: string;
    googleDocUrl?: string;
    sourceName?: string;   // file name when opened with "Open notes file"
}
