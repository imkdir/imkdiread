#if os(macOS)
// Ported from Astro: astro-social-projection-transport-closure-replacement.tar.gz
// 2026-12-02, SHA-256 3f0834ad218188863549d336c651a2bbed5394e01acf363e61d83440e194697e.
// Source: Views/Common/Interaction/AstroRescanSymbolView.swift (namespace and symbol initializer only)
import AppKit
import SwiftUI

struct PlatoRescanSymbolView: NSViewRepresentable {
    var isScanning: Bool
    var size: CGFloat

    func makeNSView(context: Context) -> PlatoRescanSymbolNSView {
        PlatoRescanSymbolNSView(size: size)
    }

    func updateNSView(_ view: PlatoRescanSymbolNSView, context: Context) {
        view.update(size: size, isScanning: isScanning)
    }
}

final class PlatoRescanSymbolNSView: NSView {
    private enum AnimationState {
        case idle
        case rotating(startTime: CFTimeInterval)
        case finishing
    }

    private static let rotationAnimationKey = "plato.rescan.rotation"
    private static let rotationDuration: CFTimeInterval = 1.8
    private let symbolView: NSHostingView<AnyView>
    private var symbolSize: CGFloat
    private var animationState = AnimationState.idle
    private var finishTask: DispatchWorkItem?

    init(size: CGFloat) {
        symbolSize = size
        symbolView = NSHostingView(rootView: Self.symbol(size: size))
        super.init(frame: NSRect(origin: .zero, size: NSSize(width: size, height: size)))
        symbolView.wantsLayer = true
        symbolView.layer?.anchorPoint = CGPoint(x: 0.5, y: 0.5)
        addSubview(symbolView)
        update(size: size, isScanning: false)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override var intrinsicContentSize: NSSize {
        NSSize(width: symbolSize, height: symbolSize)
    }

    override func layout() {
        super.layout()
        let fittingSize = symbolView.fittingSize
        symbolView.frame = NSRect(
            x: bounds.midX - fittingSize.width / 2,
            y: bounds.midY - fittingSize.height / 2,
            width: fittingSize.width,
            height: fittingSize.height)
        symbolView.layer?.anchorPoint = CGPoint(x: 0.5, y: 0.5)
        symbolView.layer?.position = CGPoint(x: bounds.midX, y: bounds.midY)
    }

    func update(size: CGFloat, isScanning: Bool) {
        if symbolSize != size {
            symbolSize = size
            symbolView.rootView = Self.symbol(size: size)
            invalidateIntrinsicContentSize()
            needsLayout = true
        }

        if isScanning {
            startAnimatingIfNeeded()
        } else {
            stopAnimating()
        }
    }

    private func startAnimatingIfNeeded() {
        if case .finishing = animationState {
            finishTask?.cancel()
            finishTask = nil
            symbolView.layer?.removeAnimation(forKey: Self.rotationAnimationKey)
            symbolView.layer?.setAffineTransform(.identity)
            animationState = .idle
        }
        guard case .idle = animationState, let layer = symbolView.layer else { return }

        let animation = CABasicAnimation(keyPath: "transform.rotation.z")
        animation.fromValue = 0
        animation.toValue = -Double.pi * 2
        animation.duration = Self.rotationDuration
        animation.repeatCount = .infinity
        animation.isRemovedOnCompletion = false
        let startTime = layer.convertTime(CACurrentMediaTime(), from: nil)
        animation.beginTime = startTime
        layer.add(animation, forKey: Self.rotationAnimationKey)
        animationState = .rotating(startTime: startTime)
    }

    private func stopAnimating() {
        guard case .rotating(let startTime) = animationState,
              let layer = symbolView.layer
        else { return }

        let now = layer.convertTime(CACurrentMediaTime(), from: nil)
        let elapsed = max(0, now - startTime)
        let progress = elapsed.truncatingRemainder(dividingBy: Self.rotationDuration)
            / Self.rotationDuration
        let remainingDuration = progress < 0.001
            ? Self.rotationDuration
            : Self.rotationDuration * (1 - progress)
        let currentAngle = -Double.pi * 2 * progress

        layer.removeAnimation(forKey: Self.rotationAnimationKey)
        let finishingAnimation = CABasicAnimation(keyPath: "transform.rotation.z")
        finishingAnimation.fromValue = currentAngle
        finishingAnimation.toValue = -Double.pi * 2
        finishingAnimation.duration = remainingDuration
        finishingAnimation.timingFunction = CAMediaTimingFunction(name: .linear)
        finishingAnimation.isRemovedOnCompletion = false
        finishingAnimation.fillMode = .forwards
        layer.add(finishingAnimation, forKey: Self.rotationAnimationKey)
        animationState = .finishing

        let finishTask = DispatchWorkItem { [weak self] in
            guard let self, case .finishing = self.animationState else { return }
            self.symbolView.layer?.removeAnimation(forKey: Self.rotationAnimationKey)
            self.symbolView.layer?.setAffineTransform(.identity)
            self.animationState = .idle
            self.finishTask = nil
        }
        self.finishTask = finishTask
        DispatchQueue.main.asyncAfter(
            deadline: .now() + remainingDuration,
            execute: finishTask)
    }

    private static func symbol(size: CGFloat) -> AnyView {
        AnyView(
            Image(systemName: "arrow.triangle.2.circlepath")
                .font(.system(size: size, weight: .semibold))
                .foregroundStyle(.primary)
        )
    }
}
#endif
