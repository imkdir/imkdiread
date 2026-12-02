import SwiftUI

@main
struct PlatoApp: App {
    #if os(macOS)
    @State private var mac = PlatoMacAppModel()

    var body: some Scene {
        Window("Plato", id: "library") {
            PlatoMacShell(app: mac)
                .frame(minWidth: 640, minHeight: 440)
        }
        .defaultSize(width: 1120, height: 760)
        .windowResizability(.contentMinSize)
        .commands { PlatoMacCommands() }

        Settings {
            PlatoMacSettings(app: mac)
        }
    }
    #else
    var body: some Scene {
        WindowGroup {
            ConnectionView()
                .preferredColorScheme(.dark)
        }
    }
    #endif
}

struct ConnectionView: View {
    @AppStorage("plato.server") private var server = "http://127.0.0.1:3001"
    @State private var username = ""
    @State private var password = ""
    @State private var inviteCode = ""
    @State private var signingUp = false
    @State private var api: PlatoAPI?
    @State private var library: SourceLibraryStore?
    @State private var working = false
    @State private var error: String?

    var body: some View {
        if let api, let library {
            if library.setupComplete {
                LibraryShell(api: api, sources: library) { self.api = nil; self.library = nil }
                    .id(api.accountID)
            } else {
                SourceSetupView(store: library, onboarding: true, done: library.finishSetup)
                    .frame(maxWidth: 520)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        } else {
            Form {
                Section("Account Server") {
                    TextField("Server URL", text: $server)
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        .keyboardType(.URL)
                        #endif
                    HStack {
                        Button("Localhost") { server = "http://127.0.0.1:3001" }
                        Button("VPS") { server = "https://imkdiread.com" }
                    }
                    .buttonStyle(.borderless)
                }
                Section(signingUp ? "Sign Up" : "Sign In") {
                    TextField("Username", text: $username)
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        #endif
                    SecureField("Password", text: $password)
                        .onSubmit { if !signingUp { authenticate() } }
                    if signingUp {
                        TextField("Invite Code", text: $inviteCode)
                            .onSubmit(authenticate)
                    }
                    if let error { Text(error).foregroundStyle(.red) }
                    Button(working ? "Connecting…" : signingUp ? "Sign Up" : "Sign In", action: authenticate)
                        .disabled(!canSubmit)
                    Button(signingUp ? "Back to Sign In" : "I’m Invited") {
                        signingUp.toggle()
                        error = nil
                    }
                    .disabled(working)
                }
            }
            .formStyle(.grouped)
            .frame(maxWidth: 440)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private var canSubmit: Bool {
        !working && !username.isEmpty && !password.isEmpty && (!signingUp || !inviteCode.isEmpty)
    }

    private func authenticate() {
        guard canSubmit else { return }
        let username = username
        let password = password
        let newAccountCode = signingUp ? inviteCode : nil
        error = nil
        working = true
        Task {
            defer { working = false }
            do {
                let origin = try PlatoAPI.serverURL(server)
                let connection = PlatoAPI(server: origin)
                let session: PlatoAPI
                if let newAccountCode {
                    session = try await connection.signUp(username: username, password: password, inviteCode: newAccountCode)
                } else {
                    session = try await connection.signIn(username: username, password: password)
                }
                library = SourceLibraryStore(api: session)
                api = session
                self.password = ""
                inviteCode = ""
                signingUp = false
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}
