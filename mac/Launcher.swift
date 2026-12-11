import AppKit
import Foundation

final class Launcher: NSObject, NSApplicationDelegate {
    var processes: [String:Process] = [:]
    var timers: [String:Timer] = [:]
    var attempts: [String:Int] = [:]
    var waiting: [String:[() -> Void]] = [:]
    var closing = false
    let addresses = ["main":URL(string:"http://127.0.0.1:8787")!, "test":URL(string:"http://127.0.0.1:8789")!, "test2":URL(string:"http://127.0.0.1:8794")!]
    func applicationDidFinishLaunching(_ notification: Notification) {
        let menu=NSMenu(), root=NSMenuItem();menu.addItem(root)
        let appMenu=NSMenu();root.submenu=appMenu
        appMenu.addItem(withTitle:"Buchhaltung im Browser öffnen", action:#selector(openBrowser), keyEquivalent:"o").target=self
        appMenu.addItem(withTitle:"Testumgebung im Browser öffnen", action:#selector(openTest), keyEquivalent:"t").target=self
        appMenu.addItem(withTitle:"Testumgebung 2 im Browser öffnen", action:#selector(openTest2), keyEquivalent:"2").target=self
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle:"Klarbuch beenden", action:#selector(quit), keyEquivalent:"q").target=self
        NSApp.mainMenu=menu
        openEnvironment("main")
    }
    func probe(_ profile:String, completion:@escaping (Bool) -> Void) {
        var request=URLRequest(url:addresses[profile]!.appendingPathComponent("api/local/health"));request.timeoutInterval=2
        URLSession.shared.dataTask(with:request) { data, response, error in
            let value=data.flatMap {try? JSONSerialization.jsonObject(with:$0) as? [String:Any]}
            let ready=value?["app"] as? String == "klarbuch-local" && value?["version"] as? Int == 3 && value?["environment"] as? String == (profile == "test2" ? "test" : profile)
            DispatchQueue.main.async {if !self.closing {completion(ready)}}
        }.resume()
    }
    func ensure(_ profile:String, completion:@escaping () -> Void) {
        if waiting[profile] != nil {waiting[profile]!.append(completion);return}
        waiting[profile]=[completion]
        probe(profile) {ready in
            if ready {self.ready(profile)} else {self.startServer(profile)}
        }
    }
    func startServer(_ profile:String) {
        guard let resources=Bundle.main.resourceURL,
              let data=try? Data(contentsOf:resources.appendingPathComponent("launch.json")),
              let config=try? JSONSerialization.jsonObject(with:data) as? [String:String],
              let project=config["project"] else {fail("Die Startkonfiguration fehlt.");return}
        let p=Process();p.executableURL=resources.appendingPathComponent("node")
        p.arguments=[URL(fileURLWithPath:project).appendingPathComponent("local-server.mjs").path]
        p.currentDirectoryURL=URL(fileURLWithPath:project)
        var environment=ProcessInfo.processInfo.environment
        environment["KLARBUCH_PROFILE"]=profile == "test2" ? "test" : profile
        if profile == "test2" {
            let work=URL(fileURLWithPath:project).deletingLastPathComponent().appendingPathComponent("Testumgebung/Neon-Anbindung-2026-10-27")
            environment["KLARBUCH_PORT"]="8794"
            environment["KLARBUCH_DATA_DIR"]=work.appendingPathComponent("Daten").path
            environment["KLARBUCH_ARCHIVE_DIR"]=work.appendingPathComponent("Ablage").path
            environment["KLARBUCH_DRIVE_DIR"]=""
        }
        p.environment=environment
        let logs=FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/Klarbuch")
        do {
            try FileManager.default.createDirectory(at:logs,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
            let log=logs.appendingPathComponent(profile == "main" ? "start.log" : (profile == "test2" ? "test2.log" : "test.log"))
            if !FileManager.default.fileExists(atPath:log.path) {FileManager.default.createFile(atPath:log.path,contents:Data(),attributes:[.posixPermissions:0o600])}
            let handle=try FileHandle(forWritingTo:log);try handle.seekToEnd();p.standardOutput=handle;p.standardError=handle
            try p.run();processes[profile]=p;attempts[profile]=0
            timers[profile]=Timer.scheduledTimer(withTimeInterval:0.4,repeats:true){_ in self.waitForServer(profile)}
        }catch {fail("Klarbuch konnte nicht gestartet werden: \(error.localizedDescription)")}
    }
    func waitForServer(_ profile:String) {
        attempts[profile,default:0] += 1
        if attempts[profile,default:0]>120 {fail("Der Start dauert zu lange. Hinweise findest du unter Library/Logs/Klarbuch.");return}
        if let process=processes[profile], !process.isRunning {fail("Die Umgebung \(profile == "main" ? "Buchhaltung" : (profile == "test2" ? "Testumgebung 2" : "Testumgebung")) konnte nicht starten. Möglicherweise ist ihr Port belegt. Hinweise findest du unter Library/Logs/Klarbuch.");return}
        probe(profile) {ready in if ready {self.ready(profile)}}
    }
    func ready(_ profile:String) {
        timers.removeValue(forKey:profile)?.invalidate()
        let callbacks=waiting.removeValue(forKey:profile) ?? []
        callbacks.forEach {$0()}
    }
    func openEnvironment(_ profile:String) {
        ensure("main") {self.ensure("test") {self.ensure("test2") {NSWorkspace.shared.open(self.addresses[profile]!)}}}
    }
    @objc func openBrowser(){openEnvironment("main")}
    @objc func openTest(){openEnvironment("test")}
    @objc func openTest2(){openEnvironment("test2")}
    @objc func quit(){NSApp.terminate(nil)}
    func applicationShouldHandleReopen(_ sender:NSApplication,hasVisibleWindows flag:Bool)->Bool {openBrowser();return false}
    func applicationShouldTerminate(_ sender:NSApplication)->NSApplication.TerminateReply {
        closing=true;timers.values.forEach {$0.invalidate()}
        let running=processes.values.filter {$0.isRunning}
        guard !running.isEmpty else {return .terminateNow}
        running.forEach {$0.terminate()}
        DispatchQueue.global().async {running.forEach {$0.waitUntilExit()};DispatchQueue.main.async {sender.reply(toApplicationShouldTerminate:true)}}
        return .terminateLater
    }
    func fail(_ message:String){timers.values.forEach {$0.invalidate()};let alert=NSAlert();alert.messageText="Klarbuch";alert.informativeText=message;alert.addButton(withTitle:"OK");alert.runModal();NSApp.terminate(nil)}
}
let app=NSApplication.shared
let delegate=Launcher()
app.delegate=delegate
app.setActivationPolicy(.regular)
app.run()
