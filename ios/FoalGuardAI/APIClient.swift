import Foundation

@MainActor
final class FoalGuardAPIClient: ObservableObject {
    @Published var currentUser: FarmUser?
    @Published var mares: [Mare] = []
    @Published var cameras: [BarnCamera] = []
    @Published var alerts: [AlertEvent] = []
    @Published var errorMessage: String?

    private let baseURL: URL
    private var authToken: String?

    init(baseURL: URL = URL(string: "http://localhost:3000")!) {
        self.baseURL = baseURL
    }

    func login(email: String, password: String) async throws {
        var req = URLRequest(url: baseURL.appendingPathComponent("auth/login"))
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONEncoder().encode(["email": email, "password": password])

        let (data, _) = try await URLSession.shared.data(for: req)
        struct LoginRes: Codable { let token: String; let user: FarmUser }
        let decoded = try JSONDecoder().decode(LoginRes.self, from: data)
        self.authToken = decoded.token
        self.currentUser = decoded.user
    }

    func refreshFarm(farmId: String = "farm-oakridge") async {
        do {
            async let maresReq: [Mare] = fetchList(path: "farms/\(farmId)/mares", key: "mares")
            async let camsReq: [BarnCamera] = fetchList(path: "farms/\(farmId)/cameras", key: "cameras")
            async let alertsReq: [AlertEvent] = fetchList(path: "farms/\(farmId)/alerts", key: "alerts")
            let (m, c, a) = try await (maresReq, camsReq, alertsReq)
            self.mares = m
            self.cameras = c
            self.alerts = a
        } catch {
            self.errorMessage = error.localizedDescription
        }
    }

    func acknowledgeAlert(alertId: String) async throws {
        var req = authorizedRequest(path: "alerts/\(alertId)/ack", method: "POST")
        req.httpBody = Data("{}".utf8)
        _ = try await URLSession.shared.data(for: req)
        await refreshFarm()
    }

    func toggleFoalGuardMode(mare: Mare) async throws {
        var req = authorizedRequest(path: "mares/\(mare.id)", method: "PATCH")
        req.httpBody = try JSONEncoder().encode(["foalguard_mode": !mare.foalguardMode])
        _ = try await URLSession.shared.data(for: req)
        await refreshFarm()
    }

    func fetchStreamToken(cameraId: String) async throws -> StreamTokenResponse {
        let req = authorizedRequest(path: "cameras/\(cameraId)/stream-token", method: "GET")
        let (data, _) = try await URLSession.shared.data(for: req)
        return try JSONDecoder().decode(StreamTokenResponse.self, from: data)
    }

    private func authorizedRequest(path: String, method: String) -> URLRequest {
        var req = URLRequest(url: baseURL.appendingPathComponent(path))
        req.httpMethod = method
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let token = authToken {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        return req
    }

    private func fetchList<T: Decodable>(path: String, key: String) async throws -> [T] {
        let req = authorizedRequest(path: path, method: "GET")
        let (data, _) = try await URLSession.shared.data(for: req)
        let dict = try JSONDecoder().decode([String: [T]].self, from: data)
        return dict[key] ?? []
    }
}
