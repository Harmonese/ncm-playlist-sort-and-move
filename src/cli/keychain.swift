import Foundation
import Security

// Secrets travel over stdin/stdout pipes, never command arguments.
let args = CommandLine.arguments
guard args.count == 4 else { exit(2) }
let operation = args[1], service = args[2], account = args[3]
let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: service,
    kSecAttrAccount as String: account
]
var result: OSStatus = errSecParam
if operation == "read" {
    var lookup = query
    lookup[kSecReturnData as String] = true
    lookup[kSecMatchLimit as String] = kSecMatchLimitOne
    var item: CFTypeRef?
    result = SecItemCopyMatching(lookup as CFDictionary, &item)
    if result == errSecSuccess, let bytes = item as? Data {
        FileHandle.standardOutput.write(bytes)
    }
} else if operation == "write" {
    let bytes = FileHandle.standardInput.readDataToEndOfFile()
    result = SecItemUpdate(query as CFDictionary, [kSecValueData as String: bytes] as CFDictionary)
    if result == errSecItemNotFound {
        var entry = query
        entry[kSecValueData as String] = bytes
        entry[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        result = SecItemAdd(entry as CFDictionary, nil)
    }
} else if operation == "delete" {
    result = SecItemDelete(query as CFDictionary)
}
if result == errSecItemNotFound { exit(4) }
if result != errSecSuccess {
    FileHandle.standardError.write(Data("Keychain operation failed\n".utf8))
    exit(1)
}
