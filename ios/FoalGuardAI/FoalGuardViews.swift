import SwiftUI
import AVKit

struct ContentView: View {
    @StateObject private var api = FoalGuardAPIClient()

    var body: some View {
        TabView {
            DashboardView(api: api)
                .tabItem { Label("Dashboard", systemImage: "square.grid.2x2") }

            FoalGuardModeView(api: api)
                .tabItem { Label("FoalGuard", systemImage: "eye.fill") }

            VideoWallView(api: api)
                .tabItem { Label("Video Wall", systemImage: "video.fill") }

            AlertsTimelineView(api: api)
                .tabItem { Label("Alerts", systemImage: "bell.badge.fill") }
        }
        .task {
            try? await api.login(email: "elena@oakridgefarm.com", password: "foalguard123")
            await api.refreshFarm()
        }
    }
}

struct DashboardView: View {
    @ObservedObject var api: FoalGuardAPIClient

    var body: some View {
        NavigationStack {
            List(api.mares) { mare in
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text(mare.name).font(.headline)
                        Spacer()
                        Text(mare.riskStatus.rawValue)
                            .font(.caption.bold())
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(mare.riskStatus == .urgent ? Color.red.opacity(0.15) : Color.green.opacity(0.15))
                            .cornerRadius(8)
                    }
                    Text("\(mare.stallNumber) · Due \(mare.dueDate)")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                    Text(mare.notes).font(.caption).lineLimit(2)
                }
                .padding(.vertical, 4)
            }
            .navigationTitle("FoalGuard AI")
            .refreshable { await api.refreshFarm() }
        }
    }
}

struct FoalGuardModeView: View {
    @ObservedObject var api: FoalGuardAPIClient

    var watchMares: [Mare] { api.mares.filter(\.foalguardMode) }

    var body: some View {
        NavigationStack {
            List(watchMares) { mare in
                VStack(alignment: .leading, spacing: 8) {
                    Text(mare.name).font(.title3.bold())
                    Text("Birth-critical watch active · \(mare.stallNumber)")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Button("End Watch") {
                        Task { try? await api.toggleFoalGuardMode(mare: mare) }
                    }
                    .buttonStyle(.bordered)
                }
            }
            .navigationTitle("FoalGuard Mode")
        }
    }
}

struct VideoWallView: View {
    @ObservedObject var api: FoalGuardAPIClient

    var body: some View {
        NavigationStack {
            List(api.cameras) { cam in
                HStack {
                    VStack(alignment: .leading) {
                        Text(cam.name).font(.headline)
                        Text("\(cam.protocolType) · \(cam.location)").font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                    Text(cam.status.uppercased())
                        .font(.caption.bold())
                        .foregroundStyle(cam.status == "online" ? .green : .red)
                }
            }
            .navigationTitle("Video Wall")
        }
    }
}

struct AlertsTimelineView: View {
    @ObservedObject var api: FoalGuardAPIClient

    var body: some View {
        NavigationStack {
            List(api.alerts) { alert in
                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text(alert.severity.rawValue.uppercased()).font(.caption2.bold())
                        Text(alert.title).font(.headline)
                    }
                    Text(alert.description).font(.caption).foregroundStyle(.secondary)
                    if alert.acknowledgedAt == nil {
                        Button("Acknowledge") {
                            Task { try? await api.acknowledgeAlert(alertId: alert.id) }
                        }
                        .buttonStyle(.borderedProminent)
                        .controlSize(.small)
                    }
                }
            }
            .navigationTitle("Alerts & Timeline")
        }
    }
}
