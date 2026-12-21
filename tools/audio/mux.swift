// Lays an audio file under a video without touching the picture (the video track is copied as it is).
//   swift tools/audio/mux.swift video.mp4 audio.m4a out.mp4
// The audio should already be AAC (afconvert -f m4af -d aac -b 256000 in.wav out.m4a).
import AVFoundation
import Foundation

let a = CommandLine.arguments
guard a.count == 4 else { print("usage: mux.swift video.mp4 audio.m4a out.mp4"); exit(2) }
let video = AVURLAsset(url: URL(fileURLWithPath: a[1]))
let audio = AVURLAsset(url: URL(fileURLWithPath: a[2]))
let out = URL(fileURLWithPath: a[3])
try? FileManager.default.removeItem(at: out)

let done = DispatchSemaphore(value: 0)
var failed: String? = nil
Task {
  do {
    guard let vt = try await video.loadTracks(withMediaType: .video).first else { throw NSError(domain: "mux", code: 1, userInfo: [NSLocalizedDescriptionKey: "no video track"]) }
    guard let at = try await audio.loadTracks(withMediaType: .audio).first else { throw NSError(domain: "mux", code: 2, userInfo: [NSLocalizedDescriptionKey: "no audio track"]) }
    let vDur = try await video.load(.duration)
    let aDur = try await audio.load(.duration)
    let comp = AVMutableComposition()
    let cv = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)!
    let ca = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)!
    try cv.insertTimeRange(CMTimeRange(start: .zero, duration: vDur), of: vt, at: .zero)
    try ca.insertTimeRange(CMTimeRange(start: .zero, duration: CMTimeMinimum(aDur, vDur)), of: at, at: .zero)
    cv.preferredTransform = try await vt.load(.preferredTransform)
    guard let ex = AVAssetExportSession(asset: comp, presetName: AVAssetExportPresetPassthrough) else { throw NSError(domain: "mux", code: 3, userInfo: [NSLocalizedDescriptionKey: "no export session"]) }
    ex.shouldOptimizeForNetworkUse = true
    try await ex.export(to: out, as: .mp4)
    let made = AVURLAsset(url: out)
    for t in try await made.load(.tracks) {
      let r = try await t.load(.timeRange)
      let f = try await t.load(.formatDescriptions).first
      let code = f.map { CMFormatDescriptionGetMediaSubType($0) } ?? 0
      let four = String(bytes: [UInt8(code >> 24 & 255), UInt8(code >> 16 & 255), UInt8(code >> 8 & 255), UInt8(code & 255)], encoding: .ascii) ?? "?"
      print("\(t.mediaType.rawValue) \(four) \(String(format: "%.3f", r.duration.seconds)) s")
    }
  } catch { failed = "\(error)" }
  done.signal()
}
done.wait()
if let f = failed { print("mux failed: \(f)"); exit(1) }
print("wrote \(out.path)")
