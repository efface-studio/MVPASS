import Foundation

typealias Session = EnrollmentSession

// A retry uses a fresh capture. A previous save is never blindly replayed.
for hasMember in [true,false] {
    for personal in [true,false] {
        for biometric in [true,false] {
            let retry = Session.retryAction(hasMember:hasMember,personal:personal,biometric:biometric)
            precondition(retry == (hasMember && personal && biometric ? .capture : .login))
        }
    }
}

// Keep the intended action while replacing only an expired grant.
for action in [Session.Action.capture,.save] {
    func check(_ now: Int64, _ manager: Int64?, _ account: Int64?, _ result: Session.Requirement) {
        precondition(Session.requirement(for:action,managerUntil:manager,memberUntil:account,now:now) == result)
    }
    check(100,180,300,.proceed)
    check(169,180,300,.proceed)
    check(170,180,300,.manager)
    check(180,nil,300,.manager)
    check(181,360,300,.proceed)
    check(290,360,300,.member)
    check(360,360,300,.manager)
    check(361,540,nil,.member)
    check(362,540,661,.proceed)
}
precondition(Session.requirement(for:.login,managerUntil:180,memberUntil:nil,now:0) == .proceed)
precondition(Session.sameMember(originalLogin:"member",originalName:"가",login:"Member",name:"가"))
precondition(!Session.sameMember(originalLogin:"member",originalName:"가",login:"another",name:"가"))
precondition(!Session.sameMember(originalLogin:"member",originalName:"가",login:"member",name:"나"))

var activity = Session.Presence(started:0)
for t: Int64 in stride(from:0,through:600_000,by:2000) {
    activity.observe(faces:1,at:t)
    precondition(!activity.unattended(at:t))
}
activity.observe(faces:0,at:650_000)
activity.observe(faces:2,at:680_000)
precondition(!activity.unattended(at:689_999))
precondition(activity.unattended(at:690_000))

var timing = Session.Timing()
timing.observe(faces:0,at:10)
timing.observe(faces:2,at:150)
precondition(timing.detected == nil)
timing.observe(faces:1,at:500)
timing.observe(faces:1,at:600)
timing.progress(ready:true,complete:false,at:700)
timing.progress(ready:false,complete:false,at:710)
precondition(timing.frontal == nil && timing.durations(saving:780,finished:800) == nil)
timing.progress(ready:true,complete:false,at:900)
timing.progress(ready:true,complete:true,at:3600)
precondition(timing.durations(saving:3599,finished:4000) == nil)
precondition(timing.durations(saving:3600,finished:3500) == nil)
let times = timing.durations(saving:3800,finished:3950)!
precondition(times.front == 400 && times.turn == 2700 && times.save == 150 && times.total == 3450)
print("재시도·동의·권한 갱신·회원 일치·10분 연속 촬영·방치 잠금·소요 시간 통과")
