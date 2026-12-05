import Cocoa

guard CommandLine.arguments.count == 3 else {
    FileHandle.standardError.write(Data("usage: SetFileIcon <file> <icon>\n".utf8))
    exit(2)
}
let target = CommandLine.arguments[1]
let iconPath = CommandLine.arguments[2]

guard let icon = NSImage(contentsOfFile: iconPath) else {
    FileHandle.standardError.write(Data("could not load icon: \(iconPath)\n".utf8))
    exit(1)
}

if NSWorkspace.shared.setIcon(icon, forFile: target, options: []) {
    print("set custom icon on \(target)")
} else {
    FileHandle.standardError.write(Data("failed to set icon on \(target)\n".utf8))
    exit(1)
}
