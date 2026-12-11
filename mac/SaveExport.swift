import AppKit
import Foundation

// The local server supplies an already generated export, never an arbitrary client path.
let app = NSApplication.shared
app.setActivationPolicy(.regular)
app.finishLaunching()
guard CommandLine.arguments.count == 2 else { exit(2) }
let source = URL(fileURLWithPath: CommandLine.arguments[1])
let panel = NSSavePanel()
panel.title = "Export speichern"
panel.message = "Wähle den Speicherort für deine Übersicht. Die Ablagekopie bleibt erhalten."
panel.nameFieldStringValue = source.lastPathComponent
panel.canCreateDirectories = true
app.activate(ignoringOtherApps: true)
do {
    if panel.runModal() == .OK, let target = panel.url {
        if source.standardizedFileURL != target.standardizedFileURL {
            try Data(contentsOf: source).write(to: target, options: .atomic)
        }
        let data = try JSONSerialization.data(withJSONObject: ["cancelled": false, "path": target.path])
        print(String(data: data, encoding: .utf8)!)
    } else { print("{\"cancelled\":true}") }
} catch {
    fputs("Die Exportdatei konnte am gewählten Ort nicht gespeichert werden.\n", stderr)
    exit(1)
}
