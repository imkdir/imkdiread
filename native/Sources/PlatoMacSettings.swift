#if os(macOS)
import AppKit
import Observation
import Security
import SwiftUI

enum PlatoMacSettingsTab: Hashable { case locations, plugins }

/// Credential presence is observable; the secret is stored only in Keychain.
@MainActor @Observable
final class GeminiCredentialModel {
    private(set) var hasKey = false
    private(set) var error: String?
    private static let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "com.imkdir.plato.gemini-api",
        kSecAttrAccount as String: "api-key"
    ]

    init() { refresh() }

    func refresh() {
        let status = SecItemCopyMatching(Self.query as CFDictionary, nil)
        switch status {
        case errSecSuccess: hasKey = true; error = nil
        case errSecItemNotFound: hasKey = false; error = nil
        default: error = "Could not read Gemini credential (\(status))."
        }
    }

    func save(_ key: String) {
        let value = key.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !value.isEmpty else { return }
        let data = Data(value.utf8)
        let status = SecItemUpdate(Self.query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if status == errSecItemNotFound {
            var item = Self.query
            item[kSecValueData as String] = data
            let added = SecItemAdd(item as CFDictionary, nil)
            guard added == errSecSuccess else { error = "Could not save Gemini credential (\(added))."; return }
        } else if status != errSecSuccess {
            error = "Could not save Gemini credential (\(status))."
            return
        }
        hasKey = true
        error = nil
    }

    func remove() {
        let status = SecItemDelete(Self.query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            error = "Could not remove Gemini credential (\(status))."
            return
        }
        hasKey = false
        error = nil
    }
}

struct PlatoMacSettings: View {
    @Bindable var app: PlatoMacAppModel

    var body: some View {
        TabView(selection: $app.settingsTab) {
            SourceSetupView(store: app.library, onboarding: false, embedded: true, done: {})
                .tabItem { Label("Locations", systemImage: "folder") }
                .tag(PlatoMacSettingsTab.locations)
            GeminiSettings(model: app.gemini)
                .tabItem { Label("Plugins", systemImage: "puzzlepiece.extension") }
                .tag(PlatoMacSettingsTab.plugins)
        }
        .frame(width: 520, height: 430)
        .onChange(of: app.library.sourceRevision, initial: true) { _, _ in app.requestRefresh() }
    }
}

private struct GeminiSettings: View {
    let model: GeminiCredentialModel
    @State private var draft = ""
    @State private var confirmRemoval = false

    var body: some View {
        Form {
            Section {
                LabeledContent("API Key") {
                    Label(model.hasKey ? "Saved in Keychain" : "Not configured",
                          systemImage: model.hasKey ? "checkmark.circle" : "key")
                        .foregroundStyle(.secondary)
                }
                SecureField(model.hasKey ? "Replacement API Key" : "API Key", text: $draft)
                    .onSubmit(save)
                HStack {
                    Button("Get an API Key…") {
                        if let url = URL(string: "https://aistudio.google.com/app/apikey") { NSWorkspace.shared.open(url) }
                    }
                    Spacer()
                    if model.hasKey {
                        Button("Remove Key", role: .destructive) { confirmRemoval = true }
                    }
                    Button("Save Key", action: save)
                        .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                if let error = model.error { Text(error).foregroundStyle(.red) }
            } header: {
                Label("Gemini API", systemImage: "sparkles")
            } footer: {
                Text("Gemini is optional. Your key is stored on this Mac. Reading and file access do not require it. API requests and key validation will be introduced separately.")
            }
        }
        .formStyle(.grouped)
        .onDisappear { draft = "" }
        .confirmationDialog("Remove the Gemini API key?", isPresented: $confirmRemoval) {
            Button("Remove Key", role: .destructive) { model.remove(); draft = "" }
        }
    }

    private func save() {
        model.save(draft)
        if model.error == nil { draft = "" }
    }
}
#endif
