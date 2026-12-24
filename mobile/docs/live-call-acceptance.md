# Live call: iOS build and on-device acceptance

Scope: the assistant's live call on iPhone, and the three audio lifecycle fixes it depends on.

## Lifecycle fixes already on this branch

All three are present in `terry/assistant-live-call`; nothing had to be merged, and no separate
patch artifact exists in the repository.

| Fix                                                                       | Where                                                                                                                                                  | State   |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| The audio category follows a mode switch on an engine that already exists | `mobile/packages/expo-two-way-audio/ios/AudioEngine.swift` (`setAssistantMode(_:)`), `ExpoTwoWayAudioModule.swift` (`useAssistantAudio`, `initialize`) | present |
| A late speech delegate callback can no longer resolve a newer utterance   | `ExpoTwoWayAudioModule.swift` (`AssistantVoice`, main-queue only, `if active === utterance`)                                                           | present |
| The reader stops on teardown, module destroy and audio interruption       | `ExpoTwoWayAudioModule.swift` (`tearDown`, `OnDestroy`, `setupAudioInterruptionCallback`)                                                              | present |

The JavaScript side of the reader is `mobile/src/personal-assistant/reader.ios.ts`.

## What was checked, and where

- Read the Swift and TypeScript sources listed above on this branch. **That is all.**
- Everything below needs macOS with Xcode and a real iPhone. **None of it was run.** This work was
  done on Windows, which has no Apple toolchain, so no build, no install and no on-device call was
  performed. Do not read any line below as a passed check.

## macOS only: build

1. Install Xcode and its command line tools, then `pnpm install` at the repository root and in
   `mobile/`.
2. Generate the native project:
   ```sh
   cd mobile
   pnpm exec expo prebuild --platform ios --clean
   ```
3. Build and install on a connected iPhone (the workspace and scheme names come from the prebuild
   output):
   ```sh
   pnpm exec expo run:ios --device
   ```
   For a signed archive instead:
   ```sh
   xcodebuild -workspace ios/<App>.xcworkspace -scheme <Scheme> \
     -configuration Release -destination 'generic/platform=iOS' build
   ```
4. Set a signing team in Xcode before installing on a device.

## iPhone only: acceptance

Each item must be observed on a real device. A simulator cannot prove the audio session category,
the interruption behaviour or the microphone permission path.

1. Start a live call. The microphone permission prompt appears once and dictation starts.
2. Turn the assistant's read-back on **after** the engine already exists. The reply is audible.
   This is fix 1; before it, an engine created in the other mode stayed silent.
3. Start a reply, tap interrupt, then start a new reply. The first utterance must not resolve the
   second one, and the phone must not keep waiting on a stale callback. This is fix 2.
4. During a reply, trigger a system interruption (incoming call, alarm, Siri). The voice stops, the
   call leaves its reading state, and the transcript does not stall. This is fix 3.
5. End the call, then leave the screen. No voice continues afterwards. This is fix 3.
6. Repeat step 4 with the app in the background and confirm the same result.

Record the device model, iOS version and the result of each item next to this file when it is run.

## Not verified

- The iOS build, install and every on-device step above.
- Any behaviour of the audio session on real hardware, including interruptions.
- Whether the three fixes behave as intended at runtime; only their presence in the source was
  confirmed.
