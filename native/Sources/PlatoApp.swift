import SwiftUI

@main
struct PlatoApp: App {
    var body: some Scene {
        WindowGroup {
            ConnectionView()
                .preferredColorScheme(.dark)
        }
    }
}

struct ConnectionView: View {
    @AppStorage("plato.server") private var server = "http://127.0.0.1:3001"
    @State private var username = ""
    @State private var password = ""
    @State private var api: PlatoAPI?
    @State private var working = false
    @State private var error: String?

    var body: some View {
        if let api {
            LibraryShell(api: api) { self.api = nil }
                .id(api.server)
        } else {
            Form {
                Section("Library server") {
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
                Section("Sign in") {
                    TextField("Username", text: $username)
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        #endif
                    SecureField("Password", text: $password)
                        .onSubmit(signIn)
                    if let error { Text(error).foregroundStyle(.red) }
                    Button(working ? "Signing in…" : "Sign in", action: signIn)
                        .disabled(working || username.isEmpty || password.isEmpty)
                }
            }
            .formStyle(.grouped)
            .frame(maxWidth: 440)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func signIn() {
        guard !working, !username.isEmpty, !password.isEmpty else { return }
        error = nil
        working = true
        Task {
            defer { working = false }
            do {
                let origin = try PlatoAPI.serverURL(server)
                api = try await PlatoAPI(server: origin).signIn(username: username, password: password)
                password = ""
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}
