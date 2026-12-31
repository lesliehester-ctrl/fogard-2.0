import Foundation

enum RiskStatus: String, Codable, CaseIterable {
    case normal = "Normal"
    case watch = "Watch"
    case urgent = "Urgent"
}

enum AlertSeverity: String, Codable, CaseIterable {
    case info = "Info"
    case watch = "Watch"
    case urgent = "Urgent"
    case critical = "Critical"
}

enum UserRole: String, Codable {
    case owner
    case barnManager = "barn_manager"
    case staff
    case vet
}

struct FarmUser: Codable, Identifiable {
    let id: String
    let farmId: String
    let name: String
    let email: String
    let role: UserRole

    enum CodingKeys: String, CodingKey {
        case id, name, email, role
        case farmId = "farm_id"
    }
}

struct Mare: Codable, Identifiable {
    let id: String
    let farmId: String
    var name: String
    var breed: String
    var age: Int
    var stallNumber: String
    var breedingDate: String
    var dueDate: String
    var riskStatus: RiskStatus
    var foalguardMode: Bool
    var vetContact: String
    var notes: String
    var daysUntilDue: Int?

    enum CodingKeys: String, CodingKey {
        case id, name, breed, age, notes
        case farmId = "farm_id"
        case stallNumber = "stall_number"
        case breedingDate = "breeding_date"
        case dueDate = "due_date"
        case riskStatus = "risk_status"
        case foalguardMode = "foalguard_mode"
        case vetContact = "vet_contact"
        case daysUntilDue = "days_until_due"
    }
}

struct BarnCamera: Codable, Identifiable {
    let id: String
    let farmId: String
    let mareId: String?
    let name: String
    let vendor: String
    let protocolType: String
    let status: String
    let location: String

    enum CodingKeys: String, CodingKey {
        case id, name, vendor, status, location
        case farmId = "farm_id"
        case mareId = "mare_id"
        case protocolType = "protocol"
    }
}

struct AlertEvent: Codable, Identifiable {
    let id: String
    let mareId: String
    let type: String
    let title: String
    let description: String
    let severity: AlertSeverity
    let timestamp: String
    let acknowledgedAt: String?
    let escalated: Int
    let clipUrl: String?

    enum CodingKeys: String, CodingKey {
        case id, type, title, description, severity, timestamp, escalated
        case mareId = "mare_id"
        case acknowledgedAt = "acknowledged_at"
        case clipUrl = "clip_url"
    }
}

struct StreamTokenResponse: Codable {
    let cameraId: String
    let hlsGatewayUrl: String
    let token: String
    let expiresInSeconds: Int

    enum CodingKeys: String, CodingKey {
        case token
        case cameraId = "camera_id"
        case hlsGatewayUrl = "hls_gateway_url"
        case expiresInSeconds = "expires_in_seconds"
    }
}
