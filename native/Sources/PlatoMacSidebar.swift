#if os(macOS)
// Ported from Astro: astro-social-projection-transport-closure-replacement.tar.gz
// 2026-12-02, SHA-256 3f0834ad218188863549d336c651a2bbed5394e01acf363e61d83440e194697e.
// Source: Navigation/UI/AstroSidebarView.swift; Views/Common/Pages/AstroCompatibility.swift (Plato route and credential-free Profile adapters)
import AppKit
import SwiftUI

@MainActor
struct PlatoMacSidebar: View {
    let app: PlatoMacAppModel
    private var store: SourceLibraryStore { app.library }
    let model: PlatoMacShellModel
    let manageSources: () -> Void
    @State private var searchText = ""
    @FocusState private var searchHasFocus: Bool

    init(app: PlatoMacAppModel, model: PlatoMacShellModel, manageSources: @escaping () -> Void) {
        self.app = app
        self.model = model
        self.manageSources = manageSources
    }

    var body: some View {
        // Astro's Sidebar is a scrollable route viewport between a search header
        // and a persistent Profile / Activity footer, not a List section.
        VStack(alignment: .leading, spacing: 0) {
            sidebarSearchBar
                .padding(.top, sidebarTopInset)
                .padding(.horizontal, 12)
                .padding(.bottom, 8)
            ScrollView {
                routeRows
                    .padding(.top, 0)
                    .padding(.horizontal, 8)
                    .frame(maxWidth: .infinity, alignment: .topLeading)
            }
            .scrollIndicators(.hidden)
            HStack(spacing: 10) {
                Button { model.navigate(to: .profile) } label: {
                    HStack(spacing: 10) {
                        Image(systemName: "person.crop.circle.fill")
                            .font(.system(size: 30)).frame(width: 34, height: 34)
                        Text("Profile").font(.system(size: 14, weight: .semibold)).lineLimit(1)
                        Spacer(minLength: 0)
                    }.contentShape(Rectangle())
                }.buttonStyle(.plain).help("Profile and Activity")
                // The selected route, not the toolbar, owns the refresh scope.
                if let scope = model.destination?.refreshScope {
                    Button { app.refresh(scope) } label: {
                        PlatoRescanSymbolView(isScanning: app.activeRefresh != nil, size: 14)
                            .frame(width: 24, height: 28)
                    }.buttonStyle(.plain).disabled(!app.canRefresh(scope))
                        .help(app.activeRefresh?.progressTitle(in: store) ?? scope.title)
                        .accessibilityLabel(scope.title)
                }
            }
            .padding(10)
            .background(model.destination == .profile ? Color.accentColor.opacity(0.16) : Color.clear, in: RoundedRectangle(cornerRadius: 12))
            .padding(.horizontal, 10).padding(.bottom, 14)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .overlay(alignment: .top) {
            if #available(macOS 26.0, *) {
                HStack(spacing: 0) {
                    Color.clear.frame(width: 88).allowsHitTesting(false)
                    PlatoSidebarWindowDragSurface()
                }
                .frame(height: 56)
            }
        }
        .platoSidebarUnderlap()
    }

    private var sidebarTopInset: CGFloat {
        if #available(macOS 26.0, *) { return 56 }
        return 8
    }

    private var routeRows: some View {
        VStack(alignment: .leading, spacing: 0) {
            sidebarRow("Library", symbol: "books.vertical", selected: model.destination == .library) {
                model.navigate(to: .library)
            }.contextMenu { refreshAction(.library) }
            sidebarRow("Photo Album", symbol: "photo.on.rectangle", selected: model.destination == .photos) {
                model.navigate(to: .photos)
            }.contextMenu { refreshAction(.photos) }
            let recent = model.recent(in: store)
            if !recent.isEmpty {
                sectionTitle("Reading")
                ForEach(recent) { book in
                    sidebarRow(book.title, symbol: "book", selected: model.destination == .book(book.id), compact: true) {
                        model.open(book)
                    }.padding(.leading, 10)
                }
            }
            sectionTitle("Locations")
            ForEach(store.sources) { source in
                sidebarRow(source.name, symbol: store.errors[source.id] == nil ? source.kind.symbol : "exclamationmark.triangle",
                    selected: model.destination == .location(source.id), compact: true) {
                    model.navigate(to: .location(source.id))
                }
                .padding(.leading, 10)
                .help(store.errors[source.id] ?? source.kind.title)
                .contextMenu { refreshAction(.location(source.id)) }
            }
            sidebarRow("Add Location…", symbol: "plus", selected: false, compact: true, action: manageSources)
                .padding(.leading, 10)
        }
    }

    private var sidebarSearchBar: some View {
        HStack(spacing: 7) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 12, weight: .semibold)).foregroundStyle(.secondary)
            TextField("Search", text: $searchText)
                .textFieldStyle(.plain)
                .focused($searchHasFocus)
                .font(.system(size: 13, weight: .medium, design: .rounded))
                .onSubmit(submitSearch)
        }
        .padding(.horizontal, 10)
        .frame(height: 32)
        .platoSidebarGlass()
    }

    private func submitSearch() {
        let clean = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return }
        searchText = ""
        model.navigate(to: .library)
        model.query = clean
    }

    private func refreshAction(_ scope: MacRefreshScope) -> some View {
        Button(scope.title, systemImage: "arrow.clockwise") { app.refresh(scope) }
            .disabled(!app.canRefresh(scope))
    }
    private func sectionTitle(_ title: String) -> some View {
        Text(title).font(.system(size: 12, weight: .semibold)).foregroundStyle(.secondary)
            .padding(.horizontal, 12).padding(.top, 20).padding(.bottom, 5)
    }

    @ViewBuilder
    private func sidebarRow(
        _ title: String, symbol: String, selected: Bool,
        checked: Binding<Bool>? = nil, compact: Bool = false,
        action: @escaping () -> Void
    ) -> some View {
        if let checked {
            // Use the platform checkbox style, not a drawn SF Symbol.
            // The Toggle owns both its checkbox and label hit-testing, so clicking
            // a checkbox cannot accidentally invoke the navigation button as well.
            Toggle(isOn: checked) {
                sidebarRowLabel(title, symbol: symbol, selected: false, compact: compact)
            }
            .toggleStyle(.checkbox)
            .controlSize(.regular)
            .padding(.horizontal, 12)
            .frame(height: 36)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityLabel(title)
        } else {
            Button(action: action) {
                sidebarRowLabel(title, symbol: symbol, selected: selected, compact: compact)
                    .padding(.horizontal, 12)
                    .frame(height: 36)
                    .contentShape(Rectangle())
                    .background(selected ? Color.accentColor.opacity(0.16) : Color.clear, in: RoundedRectangle(cornerRadius: 9))
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(selected ? .isSelected : [])
            .accessibilityLabel(title)
        }
    }

    private func sidebarRowLabel(
        _ title: String, symbol: String, selected: Bool, compact: Bool
    ) -> some View {
        HStack(spacing: 11) {
            Image(systemName: symbol)
                .font(.system(size: symbol == "chair.lounge" ? 22 : (compact ? 16 : 17), weight: symbol == "chair.lounge" ? .light : .regular))
                .frame(width: 24)
            Text(title).font(.system(size: compact ? 13 : 14)).lineLimit(1)
            Spacer(minLength: 0)
        }
        .foregroundStyle(selected ? Color.accentColor : Color.primary)
    }
}

private extension View {
    @ViewBuilder
    func platoSidebarUnderlap() -> some View {
        if #available(macOS 26.0, *) {
            ignoresSafeArea(.container, edges: .top)
        } else { self }
    }

    @ViewBuilder
    func platoSidebarGlass() -> some View {
        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            glassEffect(.clear, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
        } else {
            background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
        }
        #else
        background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
        #endif
    }
}

private struct PlatoSidebarWindowDragSurface: NSViewRepresentable {
    func makeNSView(context: Context) -> PlatoSidebarWindowDragView {
        PlatoSidebarWindowDragView(frame: .zero)
    }
    func updateNSView(_ view: PlatoSidebarWindowDragView, context: Context) {}
}

private final class PlatoSidebarWindowDragView: NSView {
    override var mouseDownCanMoveWindow: Bool { true }
    override func mouseDown(with event: NSEvent) {
        window?.performDrag(with: event)
    }
}
#endif
