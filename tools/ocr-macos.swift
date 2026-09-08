import Foundation
import Vision
import AppKit

/**
 * 本地 OCR 命令行工具（macOS Vision 框架）。
 * 用法: ocr-macos <image-path>
 * 输出: JSON 到 stdout —— { width, height, lines: [{ text, confidence, x, y, w, h }] }
 * 坐标为归一化值（0~1），y 以图片顶部为原点，行已按视觉顺序排序。
 */

struct OcrLine: Codable {
    let text: String
    let confidence: Double
    let x: Double
    let y: Double
    let w: Double
    let h: Double
}

struct OcrOutput: Codable {
    let width: Int
    let height: Int
    let lines: [OcrLine]
}

func fail(_ message: String, code: Int32 = 1) -> Never {
    FileHandle.standardError.write(Data("\(message)\n".utf8))
    exit(code)
}

let args = CommandLine.arguments
guard args.count == 2 else {
    fail("usage: ocr-macos <image-path>", code: 2)
}
let imagePath = args[1]

guard let nsImage = NSImage(contentsOfFile: imagePath),
      let cg = nsImage.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    fail("cannot read image: \(imagePath)")
}

let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.recognitionLanguages = ["zh-Hans", "en-US"]
request.usesLanguageCorrection = true

let handler = VNImageRequestHandler(cgImage: cg, options: [:])
do {
    try handler.perform([request])
} catch {
    fail("vision error: \(error)")
}

var lines: [OcrLine] = []
for obs in (request.results ?? []) {
    guard let top = obs.topCandidates(1).first else { continue }
    let b = obs.boundingBox
    // Vision 坐标系原点在左下角，转为顶部原点
    lines.append(OcrLine(
        text: top.string,
        confidence: Double(top.confidence),
        x: b.origin.x,
        y: 1.0 - b.origin.y - b.height,
        w: b.width,
        h: b.height
    ))
}

// 行排序：视觉同一行（y 接近）按 x 排，跨行按 y 排
lines.sort { a, b in
    let rowTol = max(a.h, b.h) * 0.6
    if abs(a.y - b.y) < rowTol {
        return a.x < b.x
    }
    return a.y < b.y
}

let output = OcrOutput(width: cg.width, height: cg.height, lines: lines)
do {
    let data = try JSONEncoder().encode(output)
    FileHandle.standardOutput.write(data)
} catch {
    fail("encode error: \(error)")
}
