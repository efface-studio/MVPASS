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
    @State private var persist: Bool?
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
            } message: { Text("이 기기에 저장된 사용자 정보와 얼굴 특징값, 출석 기록을 모두 삭제합니다.") }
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

    @ViewBuilder private var registration: some View {
        RegistrationFields(name: $name,affiliation: $affiliation)
        Section {
            Toggle("본인이 얼굴 특징값 처리에 동의합니다",isOn: $consent)
            Picker("보관 기간",selection: $persist) {
                Text("선택하세요").tag(Bool?.none)
                Text("이 기기에 7일간 암호화 보관").tag(Bool?.some(true))
                Text("이번에만 · 최대 5분").tag(Bool?.some(false))
            }.disabled(!consent)
        } header: { Text("사용자 본인 확인") }
        footer: {
            Text("출석 확인을 위해 이름, 소속, 얼굴 특징값과 출석 시각을 사용합니다. 사진은 저장하지 않습니다. 임시 등록은 앱을 전환하거나 5분이 지나면 지워집니다. 7일 보관을 선택하면 기한 후 앱이 실행될 때 삭제합니다. 담당자에게 삭제나 수동 확인을 요청할 수 있습니다.")
        }
        if let fieldError { Text(fieldError).foregroundStyle(Palette.warning) }
        Button("동의하고 얼굴 등록 시작") {
            do {
                guard let persist else { return }
                let person = try TrialMember(name: name,affiliation: affiliation,saved: persist)
                guard !camera.directory.contains(where: {
                    $0.name.caseInsensitiveCompare(person.name) == .orderedSame &&
                    $0.affiliation.caseInsensitiveCompare(person.affiliation) == .orderedSame
                }) else { fieldError = "같은 이름과 소속이 이미 있습니다."; return }
                guard consent, phase == .active, manager.consume() else { return }
                pending = person
                dismiss()
            } catch { fieldError = "이름은 40자, 소속은 60자 이내로 입력하세요." }
        }.disabled(!name.validRegistrationField || !affiliation.validRegistrationField || !consent || persist == nil)
            .onChange(of: consent) { if !$0 { persist = nil } }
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
                            Text(person.affiliation).font(.subheadline).foregroundStyle(Palette.muted)

                        }
                        Spacer()
                        if person.attendance(on: .now) != nil {
                            Label("출석",systemImage: "checkmark").font(.caption).foregroundStyle(Palette.green)
                        }
                        Image(systemName: "chevron.right").font(.caption).foregroundStyle(Palette.muted)
                    }.contentShape(Rectangle())
                }.privacySensitive()
            }
        } header: { Text("등록 명단 \(camera.directory.count)명") }
        footer: { Text("등록된 사용자는 출석하기에서 얼굴로 바로 출석할 수 있습니다. 수동 출석은 본인을 직접 확인한 경우에만 기록하세요.") }
    }

    @ViewBuilder private func detail(_ person: TrialMember) -> some View {
        Section {
            LabeledContent("이름",value: person.name)
            LabeledContent("소속",value: person.affiliation)
            LabeledContent("보관",value: person.saved ? "이 기기 · 7일" : "임시 · 최대 5분")
            LabeledContent("만료 시각") { Text(person.expires,format: .dateTime.month().day().hour().minute().second()) }
        }.privacySensitive()
        Section {
            if let time = person.attendance(on: .now) {
                LabeledContent("오늘 출석 완료") { Text(time,format: .dateTime.hour().minute()) }
            } else {
                Button("담당자가 직접 출석 기록") { change(person,remove: false) }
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
        name = ""; affiliation = ""; selected = nil; consent = false; persist = nil
        deleting = false; fieldError = nil
    }
}
