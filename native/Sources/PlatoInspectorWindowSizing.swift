#if os(macOS)
// Ported from Astro: astro-social-projection-transport-closure-replacement.tar.gz
// 2026-12-02, SHA-256 3f0834ad218188863549d336c651a2bbed5394e01acf363e61d83440e194697e.
// Source: Features/AppShell/Window/AstroInspectorWindowSizing.swift (type rename only)
import AppKit

/// Keep the native resize floor consistent with the panes currently in the window.
@MainActor
final class PlatoInspectorWindowSizing {
    private weak var window: NSWindow?
    private let inspectorItem: NSSplitViewItem
    private let dividerThickness: CGFloat
    private let expandedMinimumSize: NSSize
    private var visibilityObservation: NSKeyValueObservation?

    var minimumSize: NSSize {
        var size = expandedMinimumSize
        if inspectorItem.isCollapsed {
            size.width -= inspectorItem.minimumThickness + dividerThickness
        }
        return size
    }

    init(
        window: NSWindow,
        inspectorItem: NSSplitViewItem,
        dividerThickness: CGFloat,
        expandedMinimumSize: NSSize
    ) {
        self.window = window
        self.inspectorItem = inspectorItem
        self.dividerThickness = dividerThickness
        self.expandedMinimumSize = expandedMinimumSize
        // AppKit changes split-item visibility on the main thread. Apply the new
        // floor synchronously, including native divider collapses and navigation.
        // Deferring this leaves a compact window below its own resize minimum.
        visibilityObservation = inspectorItem.observe(\.isCollapsed, options: [.initial, .new]) {
            [weak self] _, _ in
            MainActor.assumeIsolated {
                guard let self, let window = self.window else { return }
                if window.minSize != self.minimumSize {
                    window.minSize = self.minimumSize
                }
            }
        }
    }
}
#endif
