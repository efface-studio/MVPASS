// macOS only. No live credentials, camera, file writes or network calls.
import Foundation

private func rejected(_ action: () throws -> Void) {
    do { try action(); fatalError("Unexpectedly accepted") } catch is Retry {}
    catch { fatalError("Expected a controlled rejection") }
}

@main
struct FaceCheckTests {
    static func main() async throws {
        let trial = uuid(), limit = epoch() + 60
        let row = try (0..<5).map { i -> String in
            var x = [Float](repeating:0,count:128)
            x[0] = 1
            x[i+1] = 0.02
            return try Vector(x).encoded
        }
        let reply: JSON = [
            "action":"templates","trial":trial,"issued_at":epoch(),"expires":limit-15,
            "profile":MoveFaceService.profile,"templates":[row]
        ]
        func parse(_ overrides: JSON = [:]) throws -> MoveFaceRoster {
            try MoveFaceRoster(reply.merging(overrides) { _,new in new },trial:trial,until:limit)
        }
        let good = try parse()
        let probes = Array(good.templates[0].prefix(3))
        precondition(LocalMatch.identify(probes,gallery:good.templates).index == 0)
        let empty = try parse(["templates":[[String]]()])
        precondition(empty.templates.isEmpty && good.fingerprint != empty.fingerprint)
        precondition(LocalMatch.identify(probes,gallery:empty.templates).index == nil)
        let full = try parse(["templates":Array(repeating:row,count:32)])
        precondition(full.templates.count == 32)
        precondition(LocalMatch.identify(probes,gallery:full.templates).index == nil)
        for bad: JSON in [
            ["action":"eligible"],["tickets":[String:String]()],["trial":uuid()],
            ["profile":"invalid"],["expires":epoch()-1],["expires":limit],
            ["templates":Array(repeating:row,count:33)],["templates":[Array(row.prefix(4))]],
            ["templates":[Array(repeating:"_",count:5)]]
        ] { rejected { _ = try parse(bad) } }
        for op in ["trial-gallery","trial-attend","member-login","member-qr","sync","local-sync",
                   "register","trial-withdraw","decide","apply","help","ota","pair",""] {
            precondition(!DeviceAPI.permits(op,body:[:]))
        }
        precondition(DeviceAPI.permits("pair",body:["client":"moveface"]))
        for op in ["moveface-read","moveface-ready","moveface-end","moveface-member","operator","trial-enroll"] {
            precondition(DeviceAPI.permits(op,body:[:]))
        }
        let service = MoveFaceService()
        for allowed in [(false,true),(true,false),(true,true)] {
            rejected { try service.enroll(good.templates[0],personal:allowed.0,biometric:allowed.1) }
        }
        service.close()
        do {
            _ = try await service.run { _ in true }
            fatalError("A closed session resumed")
        } catch is CancellationError {}
        print("MoveFace roster, consent, session, operation and match checks passed")
    }
}
