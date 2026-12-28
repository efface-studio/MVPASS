import AVFAudio
import Foundation

for sound in FaceSound.allCases {
    let url = URL(fileURLWithPath:"ipad/Pilot/Sounds/\(sound.rawValue).wav")
    let file = try AVAudioFile(forReading:url)
    let duration = Double(file.length) / file.fileFormat.sampleRate
    precondition(duration > 0 && duration <= 0.75)
    print(sound.rawValue, duration)
}
precondition(FaceSound.allCases.count == 10)
for enrolling in [false,true] {
    for reason in ["camera","depth","permission"] {
        precondition(FaceSound.failure(reason,enrolling:enrolling) == .unavailable)
    }
    for reason in ["timeout","unattended"] {
        precondition(FaceSound.failure(reason,enrolling:enrolling) == .timeout)
    }
    for reason in ["linked","enrolled"] {
        precondition(FaceSound.failure(reason,enrolling:enrolling) == (enrolling ? .duplicate : .retry))
    }
    for reason in ["unknown","ambiguous","similar","inconsistent"] {
        precondition(FaceSound.failure(reason,enrolling:enrolling) == (enrolling ? .unsaved : .retry))
    }
}
precondition(FaceSound.failure(nil,enrolling:false,recording:true) == .recordFailed)
var notice = FaceSound.CrowdNotice()
precondition(!notice.observe(ambiguous:true,now:0))
precondition(!notice.observe(ambiguous:false,now:500))
precondition(!notice.observe(ambiguous:true,now:600))
precondition(!notice.observe(ambiguous:true,now:1199))
precondition(notice.observe(ambiguous:true,now:1200))
precondition(!notice.observe(ambiguous:true,now:2200))
