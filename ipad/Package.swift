// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "FacePassCore",
    platforms: [.iOS(.v16), .macOS(.v13)],
    products: [.library(name: "FacePassCore", targets: ["FacePassCore"])],
    targets: [
        .target(name: "FacePassCore"),
        .testTarget(name: "FacePassCoreTests", dependencies: ["FacePassCore"])
    ]
)
