import SwiftUI

struct ManagerView: View {
    @ObservedObject var camera: TrialCamera
    @ObservedObject var manager: LocalOperator
    @Binding var pending: TrialMember?
    let startRegistration: Bool
    let verifyOwner: () -> Void
    let identity: String
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    @State private var raw = ""
    @State private var revealed = ""
    @State private var name = ""
    @State private var affiliation = ""
    @State private var adding = false
    @State private var consent = false
    @State private var personal = false
    @State private var sharing = false
    @State private var linkCode = ""
    @State private var renewing = false
    @State private var rotating = false
    @State private var selected: TrialMember?
    @State private var deleting = false
    @State private var fieldError: String?
    @State private var token = UUID()

    private var title: String {
        if !revealed.isEmpty { return "관리자 키 발급" }
        if !manager.authorized { return "관리자 확인" }
        return adding ? "사용자 등록" : "출석 관리"
    }

    var body: some View {
        NavigationStack {
            Form {
                if !revealed.isEmpty { issued }
                else if !manager.authorized { unlock }
                else if adding { registration }
                else if let person = selected { detail(person) }
                else { directory }
            }
            .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
            .scrollDismissesKeyboard(.interactively)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("닫기") { dismiss() }
                }
                if manager.authorized && (selected != nil || (adding && camera.count > 0)) {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("목록") { clearFields(); adding = false }
                    }
                }
            }
            .onChange(of: manager.authorized) { allowed in
                if allowed {
                    camera.showDirectory()
                    adding = startRegistration || camera.count == 0
                } else {
                    clearFields()
                    camera.hideDirectory()
                }
            }
            .onChange(of: camera.server.device) { _ in sharing = false; linkCode = "" }
            .onChange(of: camera.directory) { people in
                if let id = selected?.id {
                    selected = people.first { $0.id == id }
                    if selected == nil { clearFields() }
                }
            }
            .onDisappear { dismissKey(); clearFields(); manager.close(); camera.hideDirectory() }
            .confirmationDialog("새 키를 발급하면 기존 키를 쓸 수 없습니다.",isPresented: $rotating,titleVisibility: .visible) {
                Button("기기 소유자 확인 후 재발급",role: .destructive) { issue() }
                Button("취소",role: .cancel) {}
            }
            .alert("이 사용자를 삭제할까요?",isPresented: $deleting) {
                Button("취소",role: .cancel) {}
                Button("영구 삭제",role: .destructive) {
                    if let person = selected { change(person, remove: true) }
                }
            } message: { Text(selected?.serverConsent == nil ? "이 기기의 사용자 정보와 얼굴 특징값, 출석 기록을 삭제합니다." : "이 기기의 등록 정보와 출석 기록을 지우고 서버의 사용자 등록 해제를 요청합니다. 서버의 기존 출석 기록은 보관 정책을 따릅니다.") }
        }
        .tint(Palette.blue)
    }

    @ViewBuilder private var issued: some View {
        Section {
            Text(stride(from: 0,to: 6,by: 3).map { String(revealed.dropFirst($0).prefix(3)) }.joined(separator: "  "))
                .font(.title2.monospacedDigit().bold()).privacySensitive().frame(maxWidth: .infinity)
                .multilineTextAlignment(.center).padding(.vertical,12)
        } header: { Text("이 기기의 관리자 키") }
        footer: { Text("한 번만 표시합니다. 안전하게 보관하세요. 1분 후 자동으로 닫힙니다.") }
        Button("보관했습니다. 키 입력하기") { dismissKey() }
    }

    @ViewBuilder private var unlock: some View {
        if manager.configured && !manager.locked {
            Section {
                OperatorPad(value: $raw,busy: manager.busy,failure: manager.error) { key in
                    manager.unlock(key)
                    raw = ""
                }.padding(.vertical,12)
            } footer: { Text("5회 틀리면 잠깁니다. 한 번 인증하면 90초 안에 한 건을 처리할 수 있습니다.") }
        } else if let error = manager.error {
            Section { Text(error).foregroundStyle(Palette.warning) }
        }
        Section {
            Button(manager.configured ? "관리자 키 재발급" : "기기 소유자 확인 후 키 발급") {
                if manager.configured { rotating = true } else { issue() }
            }.disabled(manager.busy)
            Button(action: verifyOwner) { Label("기기 소유자 Face ID 확인",systemImage: "faceid") }
            if !identity.isEmpty { Text(identity).font(.footnote) }
        } header: { Text(manager.locked ? "잠금 해제" : "기기 소유자") }
        footer: {
            Text("이 기기에서만 사용하는 키입니다. 관리자 웹에서 발급한 단말 키와는 별개입니다.")
        }
    }

    private var terms: some View {
        Section {
            Toggle("개인정보 5년 보관 동의",isOn: $personal)
            Toggle("얼굴 특징값 5년 보관 별도 동의",isOn: $consent)
        } header: { Text("사용자 본인 동의") }
        footer: {
            Text("출석 확인을 위해 이름, 소속, 출석 시각과 얼굴 특징값을 동의일부터 최대 5년간 이 기기에 암호화해 보관합니다. 얼굴 사진과 깊이 영상은 저장하지 않습니다. 동의를 거부할 수 있으며, 거부 시 얼굴 출석 대신 담당자에게 출석을 요청하세요. 철회·목적 종료 시 담당자가 삭제하고, 만료 시 앱 실행 중 또는 다음 실행에서 삭제합니다.")
        }
    }

    private var serverName: String {
        camera.server.site.isEmpty ? "사업장 Mac" : camera.server.site + " · Mac"
    }

    @ViewBuilder private func consentToSync(existing: Bool) -> some View {
        if let device = camera.server.device, !camera.server.blocked {
            Section {
                Toggle(existing ? "기존 출석 내역까지 연동 동의" : "관리자 서버 연동 동의",isOn: $sharing)
                if existing, let person = selected {
                    Button("동의하고 연동하기") {
                        guard sharing, phase == .active, manager.consume() else { return }
                        camera.share(person,with: device,agreed: true)
                        dismiss()
                    }.disabled(!sharing)
                }
            } header: { Text(serverName) }
            footer: {
                Text("출석 관리용으로 이름, 소속, 출석 시각과 방식, 동의 일시와 만료일을 이 사업장 서버에도 보관합니다. 기존 보관 만료일을 넘기지 않으며, 얼굴 특징값과 사진은 보내지 않습니다. 동의하지 않아도 이 기기에서 출석할 수 있습니다. 철회는 관리자에게 요청하세요.")
            }
        }
    }

    @ViewBuilder private var connectionDetails: some View {
        Section("관리자 연동") {
            LabeledContent(serverName,value: camera.server.title)
            if let updated = camera.server.refreshed {
                LabeledContent("마지막 동기화") { Text(updated,format: .dateTime.month().day().hour().minute().second()) }
            }
            Button("지금 동기화",action: camera.refreshLink)
        }
        if let timing = camera.recentScans.latest, let end = timing.finished {
            Section("최근 얼굴 확인") {
                LabeledContent("버튼부터 판정까지",value: "\(end-timing.started) ms")
                if let first = timing.firstFrame {
                    LabeledContent("첫 카메라 화면까지",value: "\(first-timing.started) ms")
                }
                if let first = timing.firstFace, let match = timing.matched {
                    LabeledContent("얼굴 감지부터 일치까지",value: "\(match-first) ms")
                }
                if let elapsed = timing.serverWait {
                    LabeledContent("서버 확인 대기",value: "\(elapsed) ms")
                }
                if let issue = timing.frequent { LabeledContent("가장 자주 기다린 단계",value: issue) }
            }
            scanSummary
        }
    }

    private var scanSummary: some View {
        let recent = camera.recentScans
        let durations = recent.completedMS
        let inference = recent.inferenceMS
        return Section {
            LabeledContent("1초 안에 완료",value: "\(durations.filter { $0 <= 1000 }.count) / \(recent.entries.count)회")
            LabeledContent("완료하지 못한 시도",value: "\(recent.entries.count-durations.count)회")
            if let p95 = RecentScans.percentile95(durations) {
                LabeledContent("완료 시간 평균",value: "\(durations.reduce(0,+)/Int64(durations.count)) ms")
                LabeledContent("완료 시간 P95",value: "\(p95) ms")
            }
            if let p95 = RecentScans.percentile95(inference) {
                LabeledContent("특징 추출 1회 P95",value: "\(p95) ms")
            }
        } header: { Text("최근 \(recent.entries.count)회 성능") }
        footer: {
            Text("완료 시간은 출석 버튼을 누른 뒤 결과가 정해질 때까지입니다. P95는 측정값의 95%가 이 시간 안에 들어온다는 뜻입니다. 최근 20회까지만 집계하고 앱을 벗어나면 지웁니다.")
        }
    }

    private func today(_ person: TrialMember) -> Date? {
        let now = Date()
        if let web = camera.server.today[person.id], TrialMember.sameDay(web,now) { return web }
        return person.attendance(on: now)
    }

    private func status(_ person: TrialMember) -> String {
        if camera.server.conflicts.contains(person.id) { return "기존 사용자 연결 필요" }
        if camera.server.inactive.contains(person.id) { return "사용 중지" }
        if camera.server.rejected.contains(person.id) { return "출석 기간 확인 필요" }
        if camera.server.accepted.contains(person.id) { return "연동됨" }
        return person.serverConsent == nil ? "기기 내 저장" : "연동 대기"
    }

    @ViewBuilder private var registration: some View {
        Section("사용자 정보") {
            LabeledContent("이름") {
                TextField("사용자 이름",text:$name)
                    .textContentType(.name).accessibilityLabel("이름")
            }
            LabeledContent("소속") {
                TextField("회사, 팀 또는 반",text:$affiliation)
                    .accessibilityLabel("소속")
            }
        }
        .multilineTextAlignment(.trailing)
        .autocorrectionDisabled().textInputAutocapitalization(.never)
        terms
        consentToSync(existing: false)
        if let fieldError { Text(fieldError).foregroundStyle(Palette.warning) }
        Button("동의하고 얼굴 등록 시작") {
            do {
                let acceptance = try RegistrationConsent(personal: personal,biometric: consent)
                var person = try TrialMember(name: name,affiliation: affiliation,consent: acceptance)
                if sharing, let device = camera.server.device {
                    try person.share(with: device,agreed: sharing,at: Date())
                }
                guard !camera.directory.contains(where: {
                    $0.name.caseInsensitiveCompare(person.name) == .orderedSame &&
                    $0.affiliation.caseInsensitiveCompare(person.affiliation) == .orderedSame
                }) else { fieldError = "같은 이름과 소속이 이미 있습니다."; return }
                guard consent, phase == .active, manager.consume() else { return }
                pending = person
                dismiss()
            } catch { fieldError = "이름은 40자, 소속은 60자 이내로 입력하세요." }
        }.disabled(!name.validRegistrationField || !affiliation.validRegistrationField || !consent || !personal || camera.server.blocked)
    }

    @ViewBuilder private var directory: some View {
        Section {
            Button { adding = true } label: { Label("사용자 등록",systemImage: "person.badge.plus") }
        }
        Section {
            ForEach(camera.directory) { person in
                Button { selected = person } label: {
                    HStack {
                        VStack(alignment: .leading,spacing: 5) {
                            Text(person.name).font(.headline).foregroundStyle(Palette.ink)
                            Text(person.affiliation + " · " + status(person)).font(.subheadline).foregroundStyle(Palette.muted)
                        }
                        Spacer()
                        if today(person) != nil {
                            Label("출석",systemImage: "checkmark").font(.caption).foregroundStyle(Palette.green)
                        }
                        Image(systemName: "chevron.right").font(.caption).foregroundStyle(Palette.muted)
                    }.contentShape(Rectangle())
                }.privacySensitive()
            }
        } header: { Text("등록 명단 \(camera.directory.count)명") }
        footer: { Text("등록된 사용자는 출석하기에서 얼굴로 바로 출석할 수 있습니다. 수동 출석은 본인을 직접 확인한 경우에만 기록하세요.") }
        connectionDetails
    }

    @ViewBuilder private func detail(_ person: TrialMember) -> some View {
        Section {
            LabeledContent("이름",value: person.name)
            LabeledContent("소속",value: person.affiliation)
            LabeledContent("관리자 연동",value: status(person))
            LabeledContent("보관 기간",value: person.consent == nil ? "기존 동의 · 7일" : "동의일부터 5년")
            if let terms = person.consent {
                LabeledContent("동의일") { Text(terms.agreedAt,format: .dateTime.year().month().day()) }
            }
            LabeledContent("만료일") { Text(person.expires,format: .dateTime.year().month().day().hour().minute()) }
        }.privacySensitive()
        if person.serverConsent == nil, person.consent != nil {
            consentToSync(existing: true)
        }
        if camera.server.conflicts.contains(person.id), person.serverConsent?.device == camera.server.device {
            Section {
                SecureField("연결 코드 10자리",text: $linkCode)
                    .keyboardType(.numberPad).font(.body.monospacedDigit()).privacySensitive()
                    .onChange(of: linkCode) { value in
                        linkCode = String(value.filter { $0.isASCII && $0.isNumber }.prefix(10))
                    }
                Button("기존 사용자와 연결") {
                    let code = linkCode
                    guard phase == .active, code.count == 10, manager.consume() else { return }
                    camera.linkExisting(person.id,code:code)
                    dismiss()
                }.disabled(linkCode.count != 10 || !camera.server.connected || camera.server.blocked)
            } header: { Text("관리자 명단에 같은 이름과 소속이 있습니다") }
            footer: {
                Text("사용자 본인과 사번을 확인한 뒤 관리자 웹의 사용자 → 관리 → 기기 연결에서 이 기기용 코드를 발급하세요. 유효 시간은 5분입니다.")
            }
        }
        if person.consent == nil {
            if renewing {
                terms
                Button("본인 동의로 5년 보관 적용") {
                    guard let acceptance = try? RegistrationConsent(personal: personal,biometric: consent),
                          phase == .active, manager.consume() else { return }
                    camera.renew(person,with: acceptance)
                    dismiss()
                }.disabled(!personal || !consent)
            } else {
                Section { Button("5년 보관 동의 받기") { renewing = true } }
            }
        }
        Section {
            if let time = today(person) {
                LabeledContent("오늘 출석 완료") { Text(time,format: .dateTime.hour().minute()) }
            } else {
                Button("담당자가 직접 출석 기록") { change(person,remove: false) }
                    .disabled(!camera.server.allows(person))
            }
        } footer: { Text("출석 기록은 한국 시간 기준 하루 한 번 이 기기에 저장됩니다.") }
        if !person.confirmations.isEmpty {
            Section("출석 이력") {
                ForEach(person.confirmations.reversed(),id: \.self) { time in
                    LabeledContent(person.faceConfirmations?.contains(time) == true ? "얼굴인식" : "담당자 확인") { Text(time,format: .dateTime.month().day().hour().minute()) }
                }
            }
        }
        Section { Button("사용자 삭제",role: .destructive) { deleting = true } }
    }

    private func issue() {
        raw = ""
        manager.issue { key in
            revealed = key
            let id = UUID()
            token = id
            DispatchQueue.main.asyncAfter(deadline: .now()+60) { if id == token { dismissKey() } }
        }
    }

    private func change(_ person: TrialMember, remove: Bool) {
        guard phase == .active, manager.consume() else { return }
        camera.change(person,remove: remove)
        dismiss()
    }

    private func dismissKey() { token = UUID(); revealed = ""; raw = "" }
    private func clearFields() {
        name = ""; affiliation = ""; selected = nil; consent = false; personal = false; renewing = false
        deleting = false; fieldError = nil; sharing = false; linkCode = ""
    }
}
