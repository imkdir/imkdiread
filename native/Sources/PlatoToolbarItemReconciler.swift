#if os(macOS)
// Ported from Astro: astro-social-projection-transport-closure-replacement.tar.gz
// 2026-12-02, SHA-256 3f0834ad218188863549d336c651a2bbed5394e01acf363e61d83440e194697e.
// Source: Features/AppShell/Window/AstroToolbarItemReconciler.swift (names and identifier only)
import AppKit

/// Single-purpose AppKit item-order reconciler. The renderer owns routes and actions;
/// this object owns Sidebar/item ordering and Detail flexible-gap placement.
/// It never observes page, Inbox, or playback state, and never owns menu callbacks.
@MainActor
final class PlatoToolbarItemReconciler {
    weak var toolbar: NSToolbar?
    private static let pageTitleIdentifier = NSToolbarItem.Identifier("PlatoWindowToolbarPageTitle")

    /// Keep the complete Sidebar toolbar section stable while its split view
    /// collapses or expands: flexible space, native toggle, tracking separator.
    /// AppKit adjusts the flexible space within the tracked Sidebar width. Never
    /// mutate its membership to represent the collapsed state; that produces a
    /// second layout pass after the split-view animation and moves the glass.
    func synchronizeSidebarSection(isVisible: Bool) {
        guard let toolbar else { return }
        let sidebar = NSToolbarItem.Identifier.toggleSidebar
        let divider = NSToolbarItem.Identifier.sidebarTrackingSeparator
        if !isVisible {
            if let index = toolbar.items.firstIndex(where: { $0.itemIdentifier == divider }) {
                toolbar.removeItem(at: index)
            }
            removeSidebarFlexibleSpace(from: toolbar)
            if let index = toolbar.items.firstIndex(where: { $0.itemIdentifier == sidebar }) {
                toolbar.removeItem(at: index)
            }
            return
        }

        if !toolbar.items.contains(where: { $0.itemIdentifier == sidebar }) {
            toolbar.insertItem(withItemIdentifier: sidebar, at: 0)
        }
        // This is a persistent AppKit tracking item, including while the Sidebar
        // is collapsed. The native sidebar divider supplies its position; the
        // reconciler must not fight the split-view animation with item mutations.
        if !toolbar.items.contains(where: { $0.itemIdentifier == divider }),
           let index = toolbar.items.firstIndex(where: { $0.itemIdentifier == sidebar }) {
            toolbar.insertItem(withItemIdentifier: divider, at: index + 1)
        }
        // Always reserve the same Sidebar-local flexible space, including while
        // collapsed. At zero Sidebar width AppKit compresses it; when expanded it
        // keeps the button at the trailing edge without an additional toolbar
        // insertion/removal, and never moves the Detail's separate flexible gap.
        if let index = toolbar.items.firstIndex(where: { $0.itemIdentifier == sidebar }),
           index == 0 || toolbar.items[index - 1].itemIdentifier != .flexibleSpace {
            toolbar.insertItem(withItemIdentifier: .flexibleSpace, at: index)
        }
    }

    private func removeSidebarFlexibleSpace(from toolbar: NSToolbar) {
        guard let index = toolbar.items.firstIndex(where: {
            $0.itemIdentifier == NSToolbarItem.Identifier.toggleSidebar
        }), index > 0, toolbar.items[index - 1].itemIdentifier == .flexibleSpace else { return }
        toolbar.removeItem(at: index - 1)
    }

    /// Append or remove a contextual item without interpreting its domain state.
    func syncTrailingItem(_ identifier: NSToolbarItem.Identifier, isVisible: Bool) {
        guard let toolbar else { return }
        if isVisible {
            guard !toolbar.items.contains(where: { $0.itemIdentifier == identifier }) else { return }
            toolbar.insertItem(withItemIdentifier: identifier, at: toolbar.items.count)
        } else if let index = toolbar.items.firstIndex(where: { $0.itemIdentifier == identifier }) {
            toolbar.removeItem(at: index)
        }
    }

    /// AppKit's .flexibleSpace is not interchangeable with .space. Reuse the
    /// existing Detail spacer, and keep it immediately after the promoted title
    /// even when navigation, Search, or page-action toolbar items are rebuilt.
    /// The Sidebar's flexible spacer is excluded by the tracking separator.
    func ensureFlexibleSpaceAfterPromotedTitle(isVisible: Bool) {
        guard isVisible, let toolbar,
              let titleIndex = toolbar.items.firstIndex(where: {
                  $0.itemIdentifier == Self.pageTitleIdentifier
              }) else { return }
        if toolbar.items.indices.contains(titleIndex + 1),
           toolbar.items[titleIndex + 1].itemIdentifier == .flexibleSpace { return }

        let identifiers = toolbar.items.map(\.itemIdentifier)
        if let sourceIndex = Self.detailFlexibleSpaceIndex(in: identifiers) {
            toolbar.removeItem(at: sourceIndex)
        }
        guard let currentTitleIndex = toolbar.items.firstIndex(where: {
            $0.itemIdentifier == Self.pageTitleIdentifier
        }) else { return }
        toolbar.insertItem(withItemIdentifier: .flexibleSpace, at: currentTitleIndex + 1)
    }

    /// Work Detail deliberately has no promoted toolbar title. Reposition the
    /// existing Detail flexible space after navigation so Edit and native Search
    /// stay on the far side of that gap, independent of Sidebar layout.
    func ensureFlexibleSpaceAfterUntitledAnchor(
        isVisible: Bool, anchor: NSToolbarItem.Identifier
    ) {
        guard isVisible, let toolbar,
              let anchorIndex = toolbar.items.firstIndex(where: {
                  $0.itemIdentifier == anchor
              }) else { return }
        if toolbar.items.indices.contains(anchorIndex + 1),
           toolbar.items[anchorIndex + 1].itemIdentifier == .flexibleSpace { return }
        if let sourceIndex = Self.detailFlexibleSpaceIndex(
            in: toolbar.items.map(\.itemIdentifier)) {
            toolbar.removeItem(at: sourceIndex)
        }
        guard let newAnchorIndex = toolbar.items.firstIndex(where: {
            $0.itemIdentifier == anchor
        }) else { return }
        toolbar.insertItem(withItemIdentifier: .flexibleSpace, at: newAnchorIndex + 1)
    }

    /// Both titled and untitled pages place actions after their own Detail gap.
    func syncToolbarItemAfterPageGap(
        _ identifier: NSToolbarItem.Identifier,
        isVisible: Bool,
        anchor: NSToolbarItem.Identifier
    ) {
        guard let toolbar else { return }
        if !isVisible {
            if let index = toolbar.items.firstIndex(where: { $0.itemIdentifier == identifier }) {
                toolbar.removeItem(at: index)
            }
            return
        }
        guard let insertionIndex = Self.controlIndexAfterDetailGap(
            in: toolbar.items.map(\.itemIdentifier), anchor: anchor) else { return }
        if let index = toolbar.items.firstIndex(where: { $0.itemIdentifier == identifier }) {
            // An item already at the requested position must remain attached;
            // reinserting native Search restarts AppKit's width transition.
            guard index != insertionIndex else { return }
            toolbar.removeItem(at: index)
        }
        guard let refreshedIndex = Self.controlIndexAfterDetailGap(
            in: toolbar.items.map(\.itemIdentifier), anchor: anchor) else { return }
        toolbar.insertItem(withItemIdentifier: identifier,
                           at: min(refreshedIndex, toolbar.items.count))
    }

    static func controlIndexAfterDetailGap(
        in identifiers: [NSToolbarItem.Identifier], anchor: NSToolbarItem.Identifier
    ) -> Int? {
        guard let anchorIndex = identifiers.firstIndex(of: anchor),
              identifiers.indices.contains(anchorIndex + 1),
              identifiers[anchorIndex + 1] == .flexibleSpace else { return nil }
        return anchorIndex + 2
    }

    /// Index helpers are shared by the live toolbar and AppKit regression tests.
    /// The sidebar's flexible item is not part of the Detail toolbar section.
    static func detailFlexibleSpaceIndex(in identifiers: [NSToolbarItem.Identifier]) -> Int? {
        let detailStartIndex = identifiers.firstIndex(of: NSToolbarItem.Identifier.sidebarTrackingSeparator)
            .map { $0 + 1 }
            ?? identifiers.firstIndex(of: NSToolbarItem.Identifier.toggleSidebar).map { $0 + 1 }
            ?? 0
        return identifiers.indices.first {
            $0 >= detailStartIndex && identifiers[$0] == .flexibleSpace
        }
    }

    static func controlIndexAfterPromotedTitleSpace(
        in identifiers: [NSToolbarItem.Identifier]
    ) -> Int? {
        guard let titleIndex = identifiers.firstIndex(of: Self.pageTitleIdentifier),
              identifiers.indices.contains(titleIndex + 1),
              identifiers[titleIndex + 1] == .flexibleSpace else { return nil }
        return titleIndex + 2
    }

    func syncToolbarItem(
        _ identifier: NSToolbarItem.Identifier,
        isVisible: Bool,
        at insertionIndex: Int
    ) {
        guard let toolbar else { return }
        let hasItem = toolbar.items.contains { $0.itemIdentifier == identifier }
        if isVisible {
            guard !hasItem else { return }
            toolbar.insertItem(
                withItemIdentifier: identifier,
                at: min(max(0, insertionIndex), toolbar.items.count))
        } else if hasItem,
                  let index = toolbar.items.firstIndex(where: { $0.itemIdentifier == identifier })
        {
            toolbar.removeItem(at: index)
        }
    }

    func syncToolbarItem(
        _ identifier: NSToolbarItem.Identifier,
        isVisible: Bool,
        before anchorIdentifier: NSToolbarItem.Identifier
    ) {
        guard let toolbar else { return }
        let hasItem = toolbar.items.contains { $0.itemIdentifier == identifier }
        if isVisible {
            guard !hasItem else { return }
            let anchorIndex = toolbar.items.firstIndex { $0.itemIdentifier == anchorIdentifier } ?? toolbar.items.count
            toolbar.insertItem(withItemIdentifier: identifier, at: anchorIndex)
        } else if hasItem, let index = toolbar.items.firstIndex(where: { $0.itemIdentifier == identifier }) {
            toolbar.removeItem(at: index)
        }
    }

    func syncToolbarItem(
        _ identifier: NSToolbarItem.Identifier,
        isVisible: Bool,
        after anchorIdentifier: NSToolbarItem.Identifier
    ) {
        guard let toolbar else { return }
        let existingIndex = toolbar.items.firstIndex { $0.itemIdentifier == identifier }
        if isVisible {
            // A toolbar item can survive a Sidebar divider transition. Insertion alone
            // is insufficient: re-establish the actual relative order on every update.
            guard let anchorIndex = toolbar.items.firstIndex(where: { $0.itemIdentifier == anchorIdentifier }) else { return }
            if let existingIndex {
                guard existingIndex != anchorIndex + 1 else { return }
                toolbar.removeItem(at: existingIndex)
            }
            guard let currentAnchor = toolbar.items.firstIndex(where: { $0.itemIdentifier == anchorIdentifier }) else { return }
            toolbar.insertItem(withItemIdentifier: identifier, at: currentAnchor + 1)
        } else if let existingIndex {
            toolbar.removeItem(at: existingIndex)
        }
    }

}
#endif
