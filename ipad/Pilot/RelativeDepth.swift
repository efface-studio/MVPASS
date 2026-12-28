import Foundation

/// Short-baseline shape from head motion. Depth is relative to the reference
/// eye/mouth plane and expressed in eye spacings. Not a range or a depth map.
struct RelativeDepth {
    let tip: Double
    let bridge: Double

    init?(front: RGBPresence.Reading, turned: RGBPresence.Reading, side: RGBPresence.Cue) {
        let a = front.pose, b = turned.pose
        guard side.isTurn, let yaw0 = a.yaw, let yaw1 = b.yaw,
              abs(yaw0) <= 12, (7...48).contains(abs(yaw1)),
              abs(yaw1-yaw0) >= 7, abs(b.roll-a.roll) < 0.26,
              abs(b.vertical-a.vertical) < 0.14,
              let ridge0 = front.expression.bridge, let ridge1 = turned.expression.bridge,
              (0.20...0.80).contains(ridge0.x), (0.02...0.98).contains(ridge1.x),
              (0.05...0.65).contains(ridge0.y), abs(ridge1.y-ridge0.y) <= 0.15 else { return nil }
        if let pitch0 = a.pitch, let pitch1 = b.pitch, abs(pitch1-pitch0) > 16 { return nil }

        // Under weak perspective, normalising x by the apparent eye spacing
        // gives x/E + (z/E)tan(yaw). Subtract the front view to cancel x/E.
        // A planar print transformed by a homography has zero residual in the
        // eye/lip square, even if its bounding box and apparent yaw change.
        let separation = abs(tan(yaw1 * .pi/180)-tan(yaw0 * .pi/180))
        let direction = side == .left ? 1.0 : -1.0
        let dx = (turned.nose-front.nose)*direction
        let dr = (ridge1.x-ridge0.x)*direction
        let midline = (b.noseFromMidline-a.noseFromMidline)*direction
        guard separation > 0.12, dx >= 0.05, midline >= 0.06, dr > 0.009 else { return nil }

        // Convert the unit-square displacements back to relative eye units.
        // Cross-check against the linear eye-to-lip centre axis. Do not use
        // a yaw inferred from this same nose motion for triangulation.
        let span = 1 + a.vertical*(a.mouth-1)
        let tipMotion = dx*span
        // The 65- and 76-point detectors sample different bridge heights.
        // Interpolate the width in projective rather than image coordinates.
        let ridgeMotion = dr/(1 + ridge0.y*(1/a.mouth-1))
        guard abs(tipMotion-midline) <= max(0.035,0.38*midline),
              tipMotion-ridgeMotion > 0.005, ridgeMotion >= 0.1*tipMotion else { return nil }
        tip = tipMotion/separation
        bridge = ridgeMotion/separation
        guard (0.08...0.78).contains(tip), (0.018...0.62).contains(bridge) else { return nil }
    }

    // Vision's angles can be quantised. Require repeatable relief across the
    // requested hold without assuming that successive angles are identical.
    func agrees(with other: Self) -> Bool {
        abs(tip-other.tip) <= max(0.10,0.45*max(tip,other.tip))
            && abs(bridge-other.bridge) <= max(0.085,0.50*max(bridge,other.bridge))
    }
}
