import CoreImage
import Foundation

/// Post-render exposure controls on the decoded synthetic image only. These
/// are not physical lux levels, camera auto-exposure or live scene relighting.
enum ExposureControl: String, CaseIterable {
    case original, dim, bright, sidelight, backlit

    func render(_ frame: CIImage) throws -> CIImage {
        func shifted(_ stops: Double) -> CIImage {
            frame.applyingFilter("CIExposureAdjust", parameters: ["inputEV": stops])
        }
        let bounds = frame.extent
        let dark = shifted(-1.5)
        let light = shifted(0.75)
        let mask: CIImage?
        switch self {
        case .original: return frame
        case .dim: return dark
        case .bright: return light
        case .sidelight:
            mask =
                CIFilter(
                    name: "CILinearGradient",
                    parameters: [
                        "inputPoint0": CIVector(x: bounds.width * 0.40, y: bounds.midY),
                        "inputPoint1": CIVector(x: bounds.width * 0.60, y: bounds.midY),
                        "inputColor0": CIColor.black,
                        "inputColor1": CIColor.white,
                    ])?.outputImage
        case .backlit:
            mask =
                CIFilter(
                    name: "CIRadialGradient",
                    parameters: [
                        "inputCenter": CIVector(x: bounds.midX, y: bounds.midY),
                        "inputRadius0": bounds.height * 0.16,
                        "inputRadius1": bounds.height * 0.38,
                        "inputColor0": CIColor.black,
                        "inputColor1": CIColor.white,
                    ])?.outputImage
        }
        guard let mask else { throw Retry("image-light") }
        return light.applyingFilter(
            "CIBlendWithMask",
            parameters: [
                kCIInputBackgroundImageKey: dark, kCIInputMaskImageKey: mask.cropped(to: bounds),
            ]
        ).cropped(to: bounds)
    }
}
