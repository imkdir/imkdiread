import PhotosUI
import SwiftUI

struct NativeProfileView: View {
    let api: PlatoAPI
    let store: SourceLibraryStore
    @Binding var unreadCount: Int
    let openBook: (Book.ID) -> Void
    let manageSources: () -> Void
    let signOut: () -> Void

    @State private var summary: ProfileSummary?
    @State private var tagline = ""
    @State private var editingTagline = false
    @State private var selectedAvatar: PhotosPickerItem?
    @State private var error: String?

    var body: some View {
        Form {
            Section {
                VStack(spacing: 10) {
                    PhotosPicker(selection: $selectedAvatar, matching: .images) {
                        avatar
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Change Avatar")
                    Text(summary?.username ?? api.username ?? "").font(.title2.bold())
                    Button {
                        tagline = summary?.tagline ?? ""
                        editingTagline = true
                    } label: {
                        Text(summary?.tagline ?? "Add a tagline")
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Edit profile tagline")
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 14)
            }
            Section("Reading Activity") {
                ReadingHeatmap(local: store.activity, server: summary?.readingDays ?? [])
            }
            Section {
                Button(action: manageSources) {
                    HStack {
                        Label("Sources", systemImage: "folder")
                        Spacer()
                        Text(store.sources.count.formatted()).foregroundStyle(.secondary)
                    }
                }
                NavigationLink {
                    NativeInboxView(api: api, unreadCount: $unreadCount, openBook: openBook)
                } label: {
                    Label("Messages", systemImage: "envelope")
                        .badge(unreadCount)
                }
            }
            Section {
                Button("Sign Out", systemImage: "rectangle.portrait.and.arrow.right", action: signOut)
                if let error { Text(error).foregroundStyle(.red) }
            }
        }
        .formStyle(.grouped)
        .navigationTitle("Profile")
        .task { await refresh() }
        .refreshable { await refresh() }
        .task(id: selectedAvatar) {
            guard let selectedAvatar else { return }
            do {
                guard let data = try await selectedAvatar.loadTransferable(type: Data.self) else {
                    throw MediaSourceError.invalidImage
                }
                try Task.checkCancellation()
                try await api.updateAvatar(data)
                await refresh()
            } catch {
                if !Task.isCancelled { self.error = error.localizedDescription }
            }
        }
        .alert("Profile Tagline", isPresented: $editingTagline) {
            TextField("Tagline", text: $tagline)
            Button("Cancel", role: .cancel) {}
            Button("Save") {
                Task {
                    do { try await api.updateTagline(tagline); await refresh() }
                    catch { self.error = error.localizedDescription }
                }
            }
            .disabled(tagline.unicodeScalars.count > 160)
        }
    }

    private var avatar: some View {
        AsyncImage(url: api.asset(summary?.avatarURL)) { image in
            image.resizable().scaledToFill()
        } placeholder: {
            Image(systemName: "person.crop.circle.fill")
                .resizable().scaledToFit()
                .foregroundStyle(.secondary)
        }
        .frame(width: 78, height: 78)
        .clipShape(Circle())
    }

    private func refresh() async {
        do {
            let result = try await api.profileSummary()
            guard !Task.isCancelled else { return }
            summary = result
            error = nil
        } catch {
            if !Task.isCancelled { self.error = error.localizedDescription }
        }
    }
}

struct ReadingHeatmap: View {
    let local: [String: Int]
    let server: [ProfileSummary.Day]
    var activityLabel = "reading sessions"

    var body: some View {
        let totals = local.merging(Dictionary(uniqueKeysWithValues: server.map { ($0.day, $0.count) }), uniquingKeysWith: +)
        let days = gridDays
        let activeDays = days.compactMap { $0 }.filter { totals[$0, default: 0] > 0 }.count

        VStack(alignment: .leading, spacing: 12) {
            Text("\(activeDays) active days in the last 16 weeks")
                .font(.caption)
                .foregroundStyle(.secondary)
            ScrollView(.horizontal) {
                LazyHGrid(rows: Array(repeating: GridItem(.fixed(13), spacing: 4), count: 7), spacing: 4) {
                    ForEach(days.indices, id: \.self) { index in
                        if let day = days[index] {
                            let count = totals[day, default: 0]
                            RoundedRectangle(cornerRadius: 3)
                                .fill(count > 0 ? Color.accentColor.opacity(min(1, 0.32 + Double(count) * 0.16)) : .secondary.opacity(0.17))
                                .frame(width: 13, height: 13)
                                .help("\(day) · \(count) \(activityLabel)")
                                .accessibilityLabel("\(day), \(count) \(activityLabel)")
                        } else {
                            Color.clear.frame(width: 13, height: 13).accessibilityHidden(true)
                        }
                    }
                }
            }
            .frame(height: 115)
            .scrollIndicators(.hidden)
        }
        .padding(.vertical, 4)
    }

    private var gridDays: [String?] {
        var calendar = Calendar(identifier: .iso8601)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        let now = Date()
        guard let week = calendar.dateInterval(of: .weekOfYear, for: now),
              let first = calendar.date(byAdding: .weekOfYear, value: -15, to: week.start) else { return [] }
        return (0..<112).map { offset in
            guard let day = calendar.date(byAdding: .day, value: offset, to: first), day <= now else { return nil }
            return SourceLibraryStore.dayKey(day)
        }
    }
}
