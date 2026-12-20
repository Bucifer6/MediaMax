# Jellyfin device profile fixtures

Real `DeviceProfile` bodies as the Jellyfin apps send them in `POST /Items/{id}/PlaybackInfo`, used by
`test/jellyfin-profile.test.ts`. Field names and enum values are the wire spellings (PascalCase fields, `Video`,
`hls`, `EqualsAny`, `VideoRangeType`, ...). Neither app could be run here, so each file is a transcription of the
app's profile code for the device described below.

## androidtv-sdr-profile.json

Jellyfin for Android TV 0.20.2, `createDeviceProfile` in
`app/src/main/java/org/jellyfin/androidtv/util/profile/deviceProfile.kt`, serialised with the Kotlin SDK's
`ApiSerializer` JSON settings (`explicitNulls = false`, defaults not encoded: fields still at their default value,
such as `Context: Streaming` or `CopyTimestamps: false`, are left out; fields without a default, such as
`ContainerProfiles: []` and `ApplyConditions: []`, are always sent). Field names come from the SDK's generated
models (`DeviceProfile`, `DirectPlayProfile`, `TranscodingProfile`, `CodecProfile`, `ProfileCondition`,
`SubtitleProfile`); `inCollection` is `EqualsAny` with the values joined by `|`
(`ProfileConditionsBuilder.kt`); codec and container lists are joined by `,` (`DirectPlayProfileBuilder.kt`,
`TranscodingProfileBuilder.kt`).

The device: a 1080p SDR panel, an HEVC decoder with Main10 (no HDR10, HDR10+ or Dolby Vision profile levels),
an AVC decoder without High10, no AV1 and no VC1 decoder, default settings. Values from
`MediaCodecCapabilitiesTest` / `MediaCodecQuery` that this assumes:

- `supportsHevc`, `supportsHevcMain10`: true; HEVC Main and Main10 level 4.1 (`123`); HEVC max resolution 1920x1080.
- `supportsHevcHDR10`, `supportsHevcHDR10Plus`, `supportsHevcDolbyVision`, `supportsHevcDolbyVisionEL`: false.
  `KnownDefects` both false (not a Fire TV or a Shield). This gives the HEVC exclude list
  `DOVIInvalid|DOVIWithEL|DOVIWithELHDR10Plus|DOVI|DOVIWithHDR10|DOVIWithHDR10Plus|HDR10Plus|HDR10`
  (`unreportedDoviProfile7Support` false, so `DOVIWithEL` and `DOVIWithELHDR10Plus` are added first).
- `supportsAVC`: true, `supportsAVCHigh10`: false; AVC Main level 4.2 (`42`); AVC max resolution 1920x1080.
- `supportsAV1`: false, so its profile is `VideoProfile Equals none`, its max resolution 0x0, and its exclude list
  `DOVIInvalid|DOVI|DOVIWithHDR10|DOVIWithHDR10Plus|HDR10Plus|HDR10`.
- `supportsVc1`: false: `VideoProfile Equals none`, `getMaxResolution(VC1)` = 0x0 (no decoder).
- Preferences at their defaults: max bitrate `100` Mbit/s (`pref_max_bitrate`), audio `DIRECT_STREAM` (no downmix,
  so `AudioChannels <= 8`), AC3/E-AC-3/DTS/TrueHD on `AUTO` with software codecs enabled (all four allowed),
  `pgs_enabled` true, `libass_enabled` false, fMP4 transcoding off (one `ts` HLS video profile), AVC/HEVC level
  overrides `AUTO`, no HDR overrides.

## swiftfin-avplayer-profile.json

Swiftfin, AVPlayer: `DeviceProfile.build(for: .avPlayer, ...)` (`Shared/Extensions/JellyfinAPI/DeviceProfile.swift`)
with `MediaPlayerType+AVPlayer.swift` and the shared HEVC/H.264 conditions in `MediaPlayerType+Shared.swift`,
encoded by jellyfin-sdk-swift (`encodeIfPresent`: nil fields are left out; key order in the file follows each
entity's `encode(to:)`, though `JSONEncoder` does not keep any order). Device: an Apple TV 4K with HEVC and Dolby
Vision hardware decoding, no AV1 or VP9 decoding; settings at their defaults (compatibility `auto`, maximum
resolution `max` so no resolution codec profile, no forced HDR/DV transcode, no forced burn-in). The bitrate
setting `auto` sends the measured bitrate test result; `120000000` stands in for it. The codec lists are short
enough that `limitingTranscodingCodecLists` changes nothing.
