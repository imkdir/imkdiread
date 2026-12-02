#if os(macOS)
import AppKit
import Observation
import Security
import SwiftUI
import UniformTypeIdentifiers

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

// Source port: AstroDashboardCard.swift, AstroDashboardPageView.swift,
// AstroMediaLocationsPage.swift, AstroFormPage.swift, AstroPluginCard.swift and
// AstroPluginConfigurationEditor.swift (Dec 2 source replacement).
// Reference SHA-256: 3f0834ad218188863549d336c651a2bbed5394e01acf363e61d83440e194697e.
// Video-specific providers, account cards and scissors animation are excluded.
private enum PlatoDashboardValueStyle { case normal, running }

/// Front-card content is a presentation value. The surrounding card owns navigation,
/// flip state and glass/hover chrome; this value never owns those interactions.
private struct PlatoDashboardCardContent {
    var systemImageName: String
    var title: String
    var value: String
    var subtitle: String
    var valueStyle: PlatoDashboardValueStyle = .normal
    var isEnabled: Bool = true
    var iconFloats: Bool = false
}

private struct PlatoDashboardCard<Back: View>: View {
    var content: PlatoDashboardCardContent
    var cardHeight: CGFloat = 140
    var backAccessory: AnyView? = nil
    var onTap: () -> Void
    @ViewBuilder var back: (@escaping () -> Void) -> Back
    @Binding var isFlipped: Bool
    @State private var isHovered = false

    init(
        content: PlatoDashboardCardContent,
        backAccessory: AnyView? = nil,
        isFlipped: Binding<Bool> = .constant(false),
        cardHeight: CGFloat = 140,
        onTap: @escaping () -> Void,
        @ViewBuilder back: @escaping (@escaping () -> Void) -> Back
    ) {
        self.content = content
        self.cardHeight = cardHeight
        self.backAccessory = backAccessory
        self._isFlipped = isFlipped
        self.onTap = onTap
        self.back = back
    }

    init(
        content: PlatoDashboardCardContent,
        isFlipped: Binding<Bool> = .constant(false),
        cardHeight: CGFloat = 140,
        onTap: @escaping () -> Void
    ) where Back == EmptyView {
        self.init(
            content: content,
            isFlipped: isFlipped,
            cardHeight: cardHeight,
            onTap: onTap
        ) { _ in EmptyView() }
    }

    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            if isFlipped {
                back { isFlipped = false }
                    .padding(10)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                    .transition(.opacity)
            } else {
                PlatoDashboardCardFrontView(
                    content: content,
                    compact: Back.self == EmptyView.self,
                    isHovered: isHovered,
                    onTap: onTap)
                    .transition(.opacity)
            }
        }
        // Only the content changes sides. Keep one persistent control so
        // SF Symbols can replace ellipsis with xmark in the same button.
        // Back accessories anchor to the leading corner; the flip button stays
        // mounted at the trailing corner so its symbol replacement is uninterrupted.
        .overlay(alignment: .bottomLeading) {
            if isFlipped, let backAccessory {
                backAccessory
                    .transition(.opacity)
            }
        }
        .overlay(alignment: .bottomTrailing) {
            if Back.self != EmptyView.self {
                PlatoDashboardCardFlipButton(isFlipped: $isFlipped)
            }
        }
        .frame(maxWidth: .infinity, minHeight: effectiveHeight, maxHeight: effectiveHeight, alignment: .topLeading)
        .platoSettingsGlass(regular: false, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .tint(.primary) // Dashboard/Settings card controls never inherit cinematic tint.
        .animation(.easeInOut(duration: 0.16), value: isFlipped)
        .onContinuousHover { phase in
            switch phase {
            case .active(_):
                isHovered = true
            case .ended:
                isHovered = false
            }
        }
    }

    private var effectiveHeight: CGFloat { Back.self == EmptyView.self ? min(cardHeight, 72) : cardHeight }
}


/// Owns the two visual front layouts, typography and button hit regions. It has no
/// knowledge of the back view, flip binding, or Dashboard navigation state.
private struct PlatoDashboardCardFrontView: View {
    let content: PlatoDashboardCardContent
    let compact: Bool
    let isHovered: Bool
    let onTap: () -> Void

    @ViewBuilder var body: some View {
        if compact { compactFront } else { expandedFront }
    }

    private var compactFront: some View {
        Button(action: onTap) {
            HStack(spacing: 12) {
                PlatoDashboardCardIcon(systemImageName: content.systemImageName, floats: content.iconFloats,
                                       isHovered: isHovered)
                    .frame(width: 28)
                VStack(alignment: .leading, spacing: 3) {
                    Text(content.title).font(.system(size: 12, weight: .semibold))
                    if !content.subtitle.isEmpty {
                        Text(content.subtitle).font(.system(size: 10)).foregroundStyle(.secondary).lineLimit(2)
                    }
                }
                Spacer(minLength: 0)
                if !content.value.isEmpty { valueText.lineLimit(1).minimumScaleFactor(0.65) }
            }
            .padding(12)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .contentShape(RoundedRectangle(cornerRadius: 20))
        }
        .buttonStyle(.plain)
        .disabled(!content.isEnabled)
    }

    private var expandedFront: some View {
        Button(action: onTap) {
            VStack(alignment: .leading, spacing: 6) {
                PlatoDashboardCardIcon(
                    systemImageName: content.systemImageName,
                    floats: content.iconFloats,
                    isHovered: isHovered)
                Spacer(minLength: 2)
                valueText
                    .lineLimit(1)
                    .minimumScaleFactor(0.62)
                VStack(alignment: .leading, spacing: 1) {
                    Text(content.title)
                        .font(.system(size: 11, weight: .bold))
                    Text(content.subtitle)
                        .font(.system(size: 9, weight: .semibold))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .padding(10)
            .padding(.trailing, 38)
            .contentShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        }
        .buttonStyle(.plain)
        .disabled(!content.isEnabled)
        .accessibilityLabel("\(content.title): \(content.value)")
    }

    @ViewBuilder private var valueText: some View {
        switch content.valueStyle {
        case .normal:
            Text(content.value)
                .font(.system(size: content.value.count > 8 ? 18 : 24, weight: .bold, design: .rounded))
        case .running:
            Text(content.value)
                .font(.system(size: 22, weight: .bold, design: .rounded))
                .foregroundStyle(LinearGradient(colors: [Color.green, Color.mint], startPoint: .leading, endPoint: .trailing))
        }
    }
}

/// Shared dashboard-card action footprint. The icon changes, not the button's
/// identity or its position, so symbol replacement animates during the flip.
/// The Settings card's back actions (Palette, Finder and Flip) share one
/// native bordered circular button. Do not substitute a different material,
/// padding or button style for one particular symbol.
struct PlatoDashboardCardSymbolButton: View {
    var systemImageName: String
    var accessibilityLabel: String
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: systemImageName)
                .font(.system(size: 12, weight: .bold))
                .foregroundStyle(Color.primary)
                .contentTransition(.symbolEffect(.replace))
                .frame(width: 24, height: 24)
        }
        .padding(9)
        .buttonStyle(.bordered)
        .buttonBorderShape(.circle)
        .tint(.primary)
        .help(accessibilityLabel)
        .accessibilityLabel(accessibilityLabel)
    }
}

struct PlatoDashboardCardFlipButton: View {
    @Binding var isFlipped: Bool
    var frontLabel = "More options"
    var backLabel = "Close options"

    var body: some View {
        PlatoDashboardCardSymbolButton(
            systemImageName: isFlipped ? "xmark" : "ellipsis",
            accessibilityLabel: isFlipped ? backLabel : frontLabel
        ) { isFlipped.toggle() }
        .tint(.primary) // Card ellipsis/close controls keep neutral chrome.
    }
}


private struct PlatoDashboardCardIcon: View {
    var systemImageName: String
    var floats: Bool
    var isHovered: Bool
    @Environment(\.accessibilityReduceMotion) private var accessibilityReduceMotion
    @State private var floatingProgress: CGFloat = 0

    var body: some View {
        Image(systemName: systemImageName)
            .font(.system(size: 17, weight: .semibold))
            .foregroundStyle(.secondary)
        .modifier(PlatoDashboardCircularFloatingEffect(
            progress: floats && !accessibilityReduceMotion ? floatingProgress : 0,
            radius: floats && !accessibilityReduceMotion ? 2 : 0))
        .onAppear {
            restartFloatingAnimationIfNeeded()
        }
        .onChange(of: floats) { _, _ in
            restartFloatingAnimationIfNeeded()
        }
        .onChange(of: accessibilityReduceMotion) { _, _ in
            restartFloatingAnimationIfNeeded()
        }
    }

    private func restartFloatingAnimationIfNeeded() {
        floatingProgress = 0
        guard floats, !accessibilityReduceMotion else { return }
        DispatchQueue.main.async {
            withAnimation(.linear(duration: 1.8).repeatForever(autoreverses: false)) {
                floatingProgress = 1
            }
        }
    }


}

private struct PlatoDashboardCircularFloatingEffect: GeometryEffect {
    var progress: CGFloat
    var radius: CGFloat

    var animatableData: CGFloat {
        get { progress }
        set { progress = newValue }
    }

    func effectValue(size: CGSize) -> ProjectionTransform {
        let angle = progress * 2 * .pi
        return ProjectionTransform(CGAffineTransform(
            translationX: cos(angle) * radius,
            y: sin(angle) * radius))
    }
}


@MainActor
struct PlatoSettingsInspector: View {
    let app: PlatoMacAppModel
    let model: PlatoMacShellModel

    private var locationStatus: String {
        if app.library.sources.isEmpty { return "0" }
        if app.library.scanning { return "Scanning" }
        if !app.library.errors.isEmpty { return "Unreachable" }
        return "Ready"
    }

    var body: some View {
        ScrollView {
            LazyVGrid(columns: [GridItem(.flexible())], alignment: .leading, spacing: 10) {
                PlatoDashboardCard(content: PlatoDashboardCardContent(
                    systemImageName: "externaldrive", title: "Locations",
                    value: locationStatus,
                    subtitle: app.library.sources.isEmpty ? "No locations" : "\(app.library.sources.count) locations",
                    valueStyle: locationStatus == "Scanning" || locationStatus == "Ready" ? .running : .normal),
                    onTap: { model.openSettingsPage(.locations) })
                    .id("media-card")
                PlatoDashboardCard(content: PlatoDashboardCardContent(
                    systemImageName: "puzzlepiece.fill", title: "Plugins", value: "1",
                    subtitle: "Assistants"), onTap: { model.openSettingsPage(.plugins) })
                    .id("plugins-card")
            }
            .padding(.horizontal, 14)
            .padding(.top, 60)
            .padding(.bottom, 24)
        }
        .ignoresSafeArea(.container, edges: .top)
        .background(Color.clear.contentShape(Rectangle()).onTapGesture {
            NSApp.keyWindow?.makeFirstResponder(nil)
        })
    }
}

/// AstroFormPage's 680pt content column and shared Detail header.
@MainActor
private struct PlatoSettingsFormPage<Content: View>: View {
    var title: String
    var subtitle: String
    let model: PlatoMacShellModel
    let destination: MacLibraryDestination
    @ViewBuilder var content: Content
    @State private var headerHeight: CGFloat = 0
    @State private var toolbarOwnerID = UUID()

    private var scrollingBody: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: PlatoLayout.pageTitleSpacing) {
                if #available(macOS 15.0, *) {
                    PlatoDetailPageHeader(title: title, subtitle: subtitle)
                        .background {
                            GeometryReader { geometry in
                                Color.clear.preference(key: PlatoDetailPageHeaderHeightPreferenceKey.self, value: geometry.size.height)
                            }
                        }
                }
                content.frame(maxWidth: 680, alignment: .leading)
            }
            .padding(.horizontal, PlatoLayout.pagePadding)
            .padding(.bottom, PlatoLayout.pagePadding)
            .frame(maxWidth: .infinity, alignment: .topLeading)
        }
        .onPreferenceChange(PlatoDetailPageHeaderHeightPreferenceKey.self) { value in
            guard value > 0, abs(headerHeight - value) >= 0.5 else { return }
            headerHeight = value
        }
        .platoMacCollectionScrollEdge()
    }

    var body: some View {
        if #available(macOS 15.0, *) {
            scrollingBody
                .onScrollGeometryChange(for: Bool.self) { geometry in
                    PlatoDetailPageHeaderPromotion.isPromoted(headerHeight: headerHeight, topObscuredInset: 0,
                        contentOffsetY: max(0, geometry.contentOffset.y + geometry.contentInsets.top))
                } action: { _, promoted in
                    model.updateCollectionHeader(owner: toolbarOwnerID, isPromoted: promoted)
                }
                .onAppear {
                    model.publishCollectionHeader(owner: toolbarOwnerID, destination: destination, isPromoted: false, subtitle: subtitle)
                }
                .onDisappear { model.dismissCollectionHeader(owner: toolbarOwnerID) }
        } else {
            scrollingBody.padding(.top, PlatoLayout.pagePadding)
        }
    }
}

@MainActor
struct PlatoMediaLocationsPage: View {
    let app: PlatoMacAppModel
    let model: PlatoMacShellModel
    private var store: SourceLibraryStore { app.library }
    @State private var folderKind: MediaSourceKind = .local
    @State private var editingSource: MediaSource?
    @State private var choosingFolder = false
    @State private var connectingVPS = false
    @State private var error: String?
    @State private var legacyToImport: SourceLibraryStore.LegacyLibrary?

    var body: some View {
        PlatoSettingsFormPage(title: "Locations", subtitle: "Manage locations Plato scans for PDFs and images.", model: model, destination: .locations) {
            VStack(alignment: .leading, spacing: 14) {
                HStack {
                    Menu("Add") {
                        Button("Folder…", systemImage: "folder") { select(.local) }
                        Button("Dropbox…", systemImage: "folder.badge.gearshape") { select(.dropbox) }
                        Button("Remote Server…", systemImage: "server.rack") { select(.vps) }
                    }
                    .menuStyle(.borderedButton)
                    .tint(.accentColor)
                    .disabled(!store.localStoreReady)
                    Spacer(minLength: 0)
                    Button("Rescan") { app.refresh(.library) }
                        .buttonStyle(.borderedProminent)
                        .disabled(!app.canRefresh(.library))
                        .keyboardShortcut(.defaultAction)
                        .help("Rescan all locations")
                }
                .controlSize(.large)
                VStack(spacing: 0) {
                    ForEach(store.sources) { source in
                        let isReachable = store.errors[source.id] == nil
                        let scanning = store.scanning && (app.activeRefresh?.locationID == nil || app.activeRefresh?.locationID == source.id)
                        HStack(spacing: 10) {
                            HStack(spacing: 10) {
                                Image(systemName: source.kind == .vps ? "server.rack" : "folder")
                                    .foregroundStyle(.secondary)
                                Text(source.remote?.absoluteString ?? source.name)
                                    .font(.system(size: 13, weight: .medium, design: .monospaced))
                                    .lineLimit(1).truncationMode(.middle)
                                    .help(source.name)
                                if !scanning {
                                    let count = store.media.lazy.filter { $0.source.id == source.id }.count
                                    Text(count.formatted())
                                        .font(.system(size: 11, weight: .semibold, design: .rounded))
                                        .monospacedDigit().foregroundStyle(.secondary)
                                        .padding(.horizontal, 7).padding(.vertical, 3)
                                        .background(.quaternary, in: Capsule()).fixedSize()
                                        .accessibilityLabel("\(count) files")
                                }
                            }
                            .opacity(isReachable ? 1 : 0.45)
                            Spacer(minLength: 0)
                            if scanning && isReachable {
                                ProgressView().controlSize(.small).frame(width: 16, height: 16)
                                    .accessibilityLabel("Checking location")
                            } else if !isReachable {
                                Button { error = store.errors[source.id] } label: { Image(systemName: "stethoscope") }
                                    .buttonStyle(.plain).help("Why isn’t this location responding?")
                            } else if source.kind != .vps {
                                Button { reveal(source) } label: { Image(systemName: "finder") }
                                    .buttonStyle(.plain).help("Reveal in Finder")
                            }
                            Menu {
                                Button("Reconnect") { select(source.kind, editing: source) }
                                Button("Rescan") { app.refresh(.location(source.id)) }
                                    .disabled(!app.canRefresh(.location(source.id)))
                            } label: { Image(systemName: "ellipsis.circle") }
                                .menuStyle(.borderlessButton).fixedSize()
                                .accessibilityLabel("Manage \(source.name)")
                            Button(role: .destructive) {
                                do { try store.remove(source) } catch { self.error = error.localizedDescription }
                            } label: { Image(systemName: "minus.circle") }
                                .buttonStyle(.plain).accessibilityLabel("Remove \(source.name)")
                        }
                        .padding(.horizontal, 12).frame(height: 38)
                        Divider().opacity(source.id == store.sources.last?.id ? 0 : 1)
                    }
                    if store.sources.isEmpty {
                        Text("No folders yet. Add a location to scan your library.")
                            .font(.system(size: 14, weight: .medium)).foregroundStyle(.secondary)
                            .frame(maxWidth: .infinity, minHeight: 80)
                    }
                }
                .platoSettingsGlass(regular: true, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                if let error { Text(error).foregroundStyle(.red).textSelection(.enabled) }
                legacyImport
            }
        }
        .fileImporter(isPresented: $choosingFolder, allowedContentTypes: [.folder]) { result in
            do {
                try store.add(MediaSource.folder(try result.get(), kind: folderKind, id: editingSource?.id ?? UUID()))
                error = nil
            } catch { self.error = error.localizedDescription }
        }
        .sheet(isPresented: $connectingVPS) {
            VPSConnectionForm(existing: editingSource) { source, credentials in try store.add(source, credentials: credentials) }
        }
        .alert("Import previous local library?", isPresented: Binding(
            get: { legacyToImport != nil }, set: { if !$0 { legacyToImport = nil } }), presenting: legacyToImport) { legacy in
                Button("Import") {
                    do { try store.importLegacyLibrary(legacy); error = nil }
                    catch { self.error = error.localizedDescription }
                    legacyToImport = nil
                }
                Button("Cancel", role: .cancel) { legacyToImport = nil }
        } message: { _ in
            Text("Copy local locations, reading history and quotations. The original records will not be modified.")
        }
    }

    @ViewBuilder private var legacyImport: some View {
        if store.canImportLegacyLibrary && !store.legacyLibraries.isEmpty {
            VStack(alignment: .leading, spacing: 12) {
                Text("Previous Local Libraries").font(.system(size: 15, weight: .semibold, design: .rounded))
                ForEach(store.legacyLibraries) { legacy in
                    HStack {
                        VStack(alignment: .leading, spacing: 5) {
                            Text(legacy.sourceNames.isEmpty ? "Previous local library" : legacy.sourceNames.joined(separator: ", ")).font(.headline)
                            Text("\(legacy.sourceNames.count) locations · \(legacy.readingCount) reading records · \(legacy.quoteCount) quotes").font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer()
                        Button("Import…") { legacyToImport = legacy }
                    }
                }
                Text("Copy one previous account's local records into this empty library. Website catalogue records are not imported.").font(.caption).foregroundStyle(.secondary)
            }
            .padding(14)
            .platoSettingsGlass(regular: true, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
    }

    private func select(_ kind: MediaSourceKind, editing: MediaSource? = nil) {
        editingSource = editing
        if kind == .vps { connectingVPS = true }
        else { folderKind = kind; choosingFolder = true }
    }

    private func reveal(_ source: MediaSource) {
        do { try source.revealInFinder() } catch { self.error = error.localizedDescription }
    }
}

/// AstroPluginsGridPage's configured provider section and AstroPluginCard's
/// vertical expanded presentation; the credential backend is Plato's Keychain.
@MainActor
struct PlatoPluginsGridPage: View {
    let model: GeminiCredentialModel
    let shell: PlatoMacShellModel

    var body: some View {
        PlatoSettingsFormPage(title: "Plugins", subtitle: "Manage assistants for your library and reading.", model: shell, destination: .plugins) {
            VStack(alignment: .leading, spacing: 12) {
                Text("Assistants").font(.system(size: 15, weight: .semibold, design: .rounded))
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 10)], alignment: .leading, spacing: 10) {
                    PlatoGeminiPluginCard(model: model)
                }
            }
            .frame(maxWidth: .infinity, alignment: .topLeading)
        }
    }
}

@MainActor
private struct PlatoGeminiPluginCard: View {
    let model: GeminiCredentialModel
    @State private var draft = ""
    @State private var confirmRemoval = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 10) {
                Text("Gemini").font(.system(size: 15, weight: .bold, design: .rounded)).lineLimit(1)
                Spacer(minLength: 0)
            }
            VStack(alignment: .leading, spacing: 12) {
                if !model.hasKey {
                    HStack(spacing: 8) {
                        SecureField("AIzaSy...", text: $draft).accessibilityLabel("Gemini API Key")
                            .textFieldStyle(.roundedBorder).frame(maxWidth: .infinity).frame(height: 30)
                            .onSubmit(save)
                        Button {
                            if let url = URL(string: "https://aistudio.google.com/app/apikey") { NSWorkspace.shared.open(url) }
                        } label: {
                            Image(systemName: "key.horizontal").font(.system(size: 14, weight: .semibold))
                                .frame(width: 28, height: 28).contentShape(Circle())
                        }
                        .buttonStyle(.plain).help("Get API Key").accessibilityLabel("Get API Key")
                    }
                }
                if let error = model.error {
                    Text(error).font(.system(size: 10, weight: .medium, design: .rounded))
                        .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }
                HStack(spacing: 10) {
                    Spacer(minLength: 0)
                    if model.hasKey {
                        Button("Remove API Key") { confirmRemoval = true }
                    } else {
                        Button("Save", action: save)
                            .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .trailing)
            }
        }
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .frame(minHeight: 202, alignment: .top)
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .background {
            // AstroPluginCard.backgroundIdentityIcon: the reference snapshot has
            // no Gemini artwork asset, so use AstroPluginCardIcon's fallback.
            GeometryReader { proxy in
                HStack(spacing: 0) {
                    Image(systemName: "puzzlepiece.extension.fill")
                        .resizable().scaledToFit().foregroundStyle(.secondary)
                        .frame(width: max(0, proxy.size.width * 0.5 - 24), height: max(0, proxy.size.height - 28))
                        .padding(.leading, 12).opacity(0.14)
                    Spacer(minLength: 0)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            }
            .allowsHitTesting(false).accessibilityHidden(true)
        }
        .platoSettingsGlass(regular: false, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .onAppear { model.refresh() }
        .onDisappear { draft = "" }
        .confirmationDialog("Remove the Gemini API key?", isPresented: $confirmRemoval) {
            Button("Remove API Key", role: .destructive) { model.remove(); draft = "" }
        }
    }

    private func save() {
        model.save(draft)
        if model.error == nil { draft = "" }
    }
}

private extension View {
    @ViewBuilder func platoSettingsGlass<S: Shape>(regular: Bool, in shape: S) -> some View {
        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            if regular { glassEffect(.regular, in: shape) }
            else { glassEffect(.clear, in: shape) }
        } else { background(.ultraThinMaterial, in: shape) }
        #else
        background(.ultraThinMaterial, in: shape)
        #endif
    }
}
#endif
