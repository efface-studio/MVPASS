import SwiftUI

@main
struct FacePassApp: App {
    var body: some Scene { WindowGroup { StationView() } }
}

private let instructions = [
    "unpaired":"단말을 연결해 주세요", "paired":"단말이 연결되었습니다",
    "blocked":"사용이 중지된 단말입니다", "pending":"단말 검증을 기다리고 있습니다",
    "wiped":"단말 데이터를 폐기했습니다", "allow":"출입이 승인되었습니다",
    "absent":"화면 중앙에 얼굴을 맞춰 주세요", "center":"화면 중앙에 얼굴을 맞춰 주세요",
    "closer":"조금 더 가까이 와 주세요", "farther":"한 걸음 물러나 주세요",
    "landmarks":"얼굴이 가리지 않게 해 주세요", "blur":"잠시 멈춰 주세요",
    "multiple":"한 분씩 서 주세요", "scanning":"확인하고 있습니다",
    "light":"얼굴에 빛이 고르게 들도록 해 주세요", "left":"얼굴을 왼쪽으로 살짝 돌려 주세요",
    "right":"얼굴을 오른쪽으로 살짝 돌려 주세요", "front":"정면을 바라봐 주세요",
    "ticket":"등록 코드를 확인해 주세요", "enrolled":"얼굴 등록이 완료되었습니다",
    "unknown":"등록 정보를 찾지 못했습니다", "forbidden":"출입 권한이 없습니다",
    "thermal":"단말을 식히고 있습니다", "memory":"단말이 복구될 때까지 기다려 주세요",
    "offline":"네트워크 연결을 확인해 주세요", "expired":"권한 정보를 갱신해야 합니다",
    "sync_error":"동기화할 수 없습니다", "pair_error":"단말을 연결할 수 없습니다",
    "camera":"전면 카메라를 확인해 주세요", "permission":"카메라 권한이 필요합니다"
]

struct StationView: View {
    @StateObject private var kiosk = Kiosk()
    @Environment(\.scenePhase) private var phase
    @Environment(\.horizontalSizeClass) private var width
    @State private var configuring = false
    @State private var input = ""
    @State private var approvalTime = Date()
    @State private var recorded = UIScreen.main.isCaptured
    private let mint = Color(red: 0.43,green: 0.94,blue: 0.81)
    private let background = Color(red: 0.047,green: 0.137,blue: 0.196)

    private var reason: String {
        if ["pair_error","wiped"].contains(kiosk.screen.message) { return kiosk.screen.message }
        return kiosk.cameraIssue ?? kiosk.screen.message
    }
    private var tint: Color {
        if ["allow","enrolled"].contains(reason) { return mint }
        if ["blocked","forbidden","unknown","spoof","ambiguous","sync_error","expired","camera","permission"].contains(reason) {
            return Color(red: 1,green: 0.7,blue: 0.6)
        }
        return .white
    }
    private var state: String {
        ["ready":"단말 정상","blocked":"단말 정지","pending":"검증 대기",
         "sync_error":"동기화 오류"][kiosk.screen.state] ?? "단말 미등록"
    }
    private var hint: String {
        if reason == "permission" { return "설정에서 FacePass의 카메라 접근을 허용해 주세요" }
        if reason == "camera" { return "카메라 연결 상태를 확인한 뒤 다시 시도해 주세요" }
        if ["unknown","spoof","ambiguous","inconsistent"].contains(reason) {
            return "다시 시도하거나 다른 출입 수단을 이용해 주세요"
        }
        return "얼굴 사진은 저장하지 않습니다"
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                Image(systemName: "faceid").foregroundStyle(mint).accessibilityHidden(true)
                Text("FacePass").bold()
                Spacer()
                TimelineView(.periodic(from: .now,by: 1)) { context in
                    Text(context.date,format: .dateTime.hour().minute()).monospacedDigit()
                }
            }
            .font(width == .compact ? .title2 : .title)
            .padding(.horizontal,width == .compact ? 18 : 32).padding(.vertical,16)
            ZStack {
                Color(red: 0.075,green: 0.18,blue: 0.24)
                if kiosk.cameraIssue == nil {
                    Feed(session: kiosk.session).accessibilityHidden(true)
                    GeometryReader { area in
                        let width = min(area.size.width*0.68,area.size.height*0.64)
                        ZStack {
                            ForEach(0..<4) { i in
                                Ellipse().trim(from: CGFloat(i)/4+0.05, to: CGFloat(i)/4+0.2)
                                    .stroke(tint,style: StrokeStyle(lineWidth: 4,lineCap: .round))
                            }
                        }.frame(width: width,height: width*1.24)
                            .position(x: area.size.width/2,y: area.size.height/2)
                    }.accessibilityHidden(true)
                } else {
                    VStack(spacing: 24) {
                        Image(systemName: "video.slash").font(.system(size: 58,weight: .light))
                        Button("다시 시도") { kiosk.start() }.buttonStyle(.borderedProminent).tint(mint)
                            .foregroundStyle(background).controlSize(.large)
                    }
                }
            }.clipped()
            VStack(spacing: 14) {
                Text(instructions[reason] ?? "얼굴을 확인하지 못했습니다")
                    .font(width == .compact ? .title2.bold() : .largeTitle.bold()).foregroundStyle(tint).multilineTextAlignment(.center)
                if reason == "allow" {
                    Text(approvalTime,format: .dateTime.hour().minute().second()).monospacedDigit()
                } else { Text(hint).font(width == .compact ? .callout : .title3).multilineTextAlignment(.center).foregroundStyle(.secondary) }
                HStack {
                    VStack(alignment: .leading, spacing: 4) {
                        Label(kiosk.screen.online ? "네트워크 연결됨" : "오프라인",
                          systemImage: kiosk.screen.online ? "wifi" : "wifi.slash")
                        Text(state).foregroundStyle(.secondary)
                    }.font(width == .compact ? .subheadline : .body)
                    Spacer()
                    Button(kiosk.screen.paired ? "얼굴 등록" : "단말 연결") { configuring = true }
                        .tint(mint).buttonStyle(.bordered).controlSize(.large)
                }.padding(.top,12)
            }.padding(width == .compact ? 15 : 30)
        }
        .background(background.ignoresSafeArea()).preferredColorScheme(.dark)
        .alert(kiosk.screen.paired ? "직원 얼굴 등록" : "단말 연결",isPresented: $configuring) {
            SecureField(kiosk.screen.paired ? "직원 등록 코드 10자리" : "관리자가 발급한 연결 정보",text: $input)
                .keyboardType(kiosk.screen.paired ? .numberPad : .asciiCapable).autocorrectionDisabled()
            Button("취소",role: .cancel) { input = "" }
            Button("확인") { kiosk.pair(input); input = "" }
        }
        .overlay { if phase != .active || recorded { background.ignoresSafeArea() } }
        .onAppear { if phase == .active && !recorded { kiosk.start() } }
        .onChange(of: phase) { value in
            if value == .active && !recorded { kiosk.start() }
            else { input = ""; configuring = false; kiosk.stop() }
        }
        .onChange(of: reason) { value in
            if value == "allow" { approvalTime = Date() }
            if let text = instructions[value] { UIAccessibility.post(notification: .announcement,argument: text) }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIScreen.capturedDidChangeNotification)) { _ in
            recorded = UIScreen.main.isCaptured
            if recorded { kiosk.stop() } else if phase == .active { kiosk.start() }
        }
    }
}
