#if os(macOS)
// Ported from Astro: astro-social-projection-transport-closure-replacement.tar.gz
// 2026-12-02, SHA-256 3f0834ad218188863549d336c651a2bbed5394e01acf363e61d83440e194697e.
// Source: Window/AstroMacSidebarViewController.swift; Inspector/Shell/AstroMacInspectorViewController.swift; Detail/Shell/AstroMacDetailViewController+Shell.swift (domain-adapted hosting)
import AppKit
import SwiftUI

final class PlatoTransparentSidebarHostingView<Content: View>: NSHostingView<Content> {
    override var isOpaque: Bool { false }

    required init(rootView: Content) {
        super.init(rootView: rootView)
        // This is a viewport owned by NSSplitViewController, not a content-sized
        // window. Sidebar data changes must not feed a new minimum/intrinsic size
        // into the root split view and indirectly resize the application window.
        sizingOptions = []
        wantsLayer = true
        layer?.isOpaque = false
        layer?.backgroundColor = NSColor.clear.cgColor
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        nil
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        layer?.isOpaque = false
        layer?.backgroundColor = NSColor.clear.cgColor
    }
}

/// Sidebar controller is the source-adapted Astro viewport. No NSHostingController intrinsic sizing.
@MainActor
final class PlatoMacSidebarViewController: NSViewController {
    private let content: PlatoMacSidebar
    private var hostingView: NSHostingView<AnyView>?

    init(content: PlatoMacSidebar) {
        self.content = content
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { nil }

    override func loadView() {
        let containerView = NSView()
        containerView.wantsLayer = true
        containerView.layer?.backgroundColor = NSColor.clear.cgColor
        containerView.layer?.zPosition = 10
        view = containerView
        let hostingView = PlatoTransparentSidebarHostingView(rootView: AnyView(content))
        hostingView.translatesAutoresizingMaskIntoConstraints = false
        hostingView.wantsLayer = true
        hostingView.layer?.isOpaque = false
        hostingView.layer?.backgroundColor = NSColor.clear.cgColor
        view.addSubview(hostingView)
        self.hostingView = hostingView
        NSLayoutConstraint.activate([
            hostingView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            hostingView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            hostingView.topAnchor.constraint(equalTo: view.topAnchor),
            hostingView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
    }
}

/// Source-adapted Detail/Inspector hosting layout. The split item is the size authority.
@MainActor
final class PlatoMacDetailViewController: NSViewController {
    private let content: PlatoMacDetail
    init(content: PlatoMacDetail) { self.content = content; super.init(nibName: nil, bundle: nil) }
    required init?(coder: NSCoder) { nil }
    override func loadView() {
        let containerView = NSView()
        containerView.wantsLayer = true
        containerView.layer?.backgroundColor = NSColor.clear.cgColor
        view = containerView
        installPlatoPaneContent(content, in: view)
    }
}

@MainActor
final class PlatoMacInspectorViewController: NSViewController {
    private let content: PlatoMacInspector
    init(content: PlatoMacInspector) { self.content = content; super.init(nibName: nil, bundle: nil) }
    required init?(coder: NSCoder) { nil }
    override func loadView() {
        let effectView = NSVisualEffectView()
        effectView.material = .sidebar
        effectView.blendingMode = .behindWindow
        effectView.state = .active
        effectView.clipsToBounds = true
        view = effectView
        installPlatoPaneContent(content, in: view)
    }
}

@MainActor
private func installPlatoPaneContent<Content: View>(_ content: Content, in view: NSView) {
    let hostingView = NSHostingView(rootView: content)
    hostingView.sizingOptions = []
    hostingView.translatesAutoresizingMaskIntoConstraints = false
    hostingView.wantsLayer = true
    hostingView.layer?.backgroundColor = NSColor.clear.cgColor
    view.addSubview(hostingView)
    NSLayoutConstraint.activate([
        hostingView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
        hostingView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        hostingView.topAnchor.constraint(equalTo: view.topAnchor),
        hostingView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
    ])
}
#endif
