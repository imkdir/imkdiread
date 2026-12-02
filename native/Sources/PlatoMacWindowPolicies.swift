#if os(macOS)
// Ported from Astro: astro-social-projection-transport-closure-replacement.tar.gz
// 2026-12-02, SHA-256 3f0834ad218188863549d336c651a2bbed5394e01acf363e61d83440e194697e.
// Source: Views/Common/Pages/AstroLayout.swift (shell dimensions and Search); Window/AstroMainWindowFramePolicies.swift
import AppKit
import SwiftUI

enum PlatoLayout {
    // A new window must leave a useful Detail viewport with both side panes visible.
    // User-resized frames larger than the minimum are restored, not reset to this default.
    static let mainWindowDefaultWidth: CGFloat = 1208
    static let mainWindowDefaultHeight: CGFloat = 740

    // Panel Layout
    static let sidebarMinWidth: CGFloat = 210
    static let sidebarMaxWidth: CGFloat = 300
    static let sidebarIdealPercentage: CGFloat = 0.2

    // The Detail pane may compact below its preferred 560pt width while the
    // Sidebar and Inspector remain open. This is a resizing floor, not an ideal.
    static let detailMinWidth: CGFloat = 460

    static let inspectorMinWidth: CGFloat = 300
    static let inspectorMaxWidth: CGFloat = 450
    static let inspectorIdealPercentage: CGFloat = 0.25

    // With Inspector open, a window starts at 1208pt and resizes down to 980pt.
    // Hiding Inspector removes its minimum thickness and divider from that floor.
    // Keep split-view minimums within it; preferred pane widths are separate.
    static let mainWindowMinWidth: CGFloat = 980

    // Page Layout
    static let pagePadding: CGFloat = 28
    static let pageTitleSpacing: CGFloat = 18
    static let pageTitleFontSize: CGFloat = 32

}

enum PlatoToolbarSearchMetrics {
    static let width: CGFloat = 220
    static let height: CGFloat = 34

    @MainActor
    static func configureWidth(of item: NSSearchToolbarItem) {
        item.preferredWidthForSearchField = width
        // The focus preference alone leaves idle width to AppKit's available
        // space calculation, so adjacent actions change Search's footprint.
        // Yield to native collapse/focus constraints when space is limited.
        let idleWidth = item.searchField.widthAnchor.constraint(equalToConstant: width)
        idleWidth.priority = .defaultHigh
        idleWidth.isActive = true
    }
}


/// Keep a completed resize on the display where the gesture began, including negative-origin displays.
/// The main window's default is independent of its saved user frame. Only frames
/// inherited from the old, too-small floor are reset, never ordinary saved sizes.
enum PlatoMainWindowLaunchFrame {
    static let defaultSize = NSSize(
        width: PlatoLayout.mainWindowDefaultWidth,
        height: PlatoLayout.mainWindowDefaultHeight)

    static func recoverIfUndersized(
        _ frame: NSRect,
        minimumSize: NSSize,
        visibleFrame: NSRect?
    ) -> NSRect {
        guard frame.width < minimumSize.width || frame.height < minimumSize.height else {
            return frame
        }

        let desiredSize = NSSize(
            width: max(frame.width, minimumSize.width),
            height: max(frame.height, minimumSize.height))
        // Respect a user's former window size as closely as possible. The
        // default launch size belongs only to new windows; autosave recovery
        // must not silently expand a compact window to the launch default.
        let size = NSSize(
            width: max(minimumSize.width, min(desiredSize.width, visibleFrame?.width ?? desiredSize.width)),
            height: max(minimumSize.height, min(desiredSize.height, visibleFrame?.height ?? desiredSize.height)))
        let proposed = NSRect(
            x: frame.midX - (size.width / 2),
            y: frame.maxY - size.height,
            width: size.width,
            height: size.height)
        guard let visibleFrame else { return proposed }
        return PlatoWindowResizeBounds.constrain(proposed, to: visibleFrame)
    }
}

enum PlatoWindowResizeBounds {
    static func constrain(_ frame: NSRect, to visibleFrame: NSRect) -> NSRect {
        var result = frame
        result.origin.x = min(max(frame.minX, visibleFrame.minX), max(visibleFrame.minX, visibleFrame.maxX - frame.width))
        result.origin.y = min(max(frame.minY, visibleFrame.minY), max(visibleFrame.minY, visibleFrame.maxY - frame.height))
        return result
    }
}

// AstroLayout.swift: canonical Detail header and scroll promotion threshold.
struct PlatoDetailPageHeaderHeightPreferenceKey: PreferenceKey {
    static let defaultValue: CGFloat = 0

    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) {
        value = max(value, nextValue())
    }
}

/// Canonical title/subtitle/search row for ordinary Detail pages. Page renderers declare
/// the semantic header content; the Detail shell owns typography, spacing and sticky chrome.
struct PlatoDetailPageHeader: View {
    var title: String
    var subtitle: String
    var titleAccessory: AnyView? = nil
    var subtitleAccessory: AnyView? = nil
    var trailingAccessory: AnyView? = nil

    var body: some View {
        HStack(alignment: .center, spacing: 16) {
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Text(title)
                        .font(.system(
                            size: PlatoLayout.pageTitleFontSize,
                            weight: .semibold,
                            design: .rounded))
                    if let titleAccessory {
                        titleAccessory
                    }
                }
                if !subtitle.isEmpty || subtitleAccessory != nil {
                    HStack(alignment: .center, spacing: 8) {
                        if !subtitle.isEmpty {
                            Text(subtitle)
                                .font(.system(size: 13, weight: .medium, design: .rounded))
                                .foregroundStyle(.secondary)
                                .lineLimit(2)
                        }
                        if let subtitleAccessory {
                            subtitleAccessory
                        }
                    }
                }
            }
            Spacer(minLength: 8)
            if let trailingAccessory {
                trailingAccessory
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

enum PlatoDetailPageHeaderPromotion {
    static func isPromoted(
        headerHeight: CGFloat,
        topObscuredInset: CGFloat,
        contentOffsetY: CGFloat
    ) -> Bool {
        guard headerHeight > 0 else { return false }
        let headerBottomY = max(0, topObscuredInset) + headerHeight
        return contentOffsetY >= headerBottomY
    }
}

#endif
