import VitalsMachine

// The data the app shows, published by Core so views never import VitalsMachine.
// Only plain values and formatters belong here: anything that reads hardware,
// spawns a process or deletes files is reached through a model and Core instead.

// Infrastructure every layer shares.
package typealias Channel = VitalsMachine.Channel
package typealias AppInfo = VitalsMachine.AppInfo
package typealias DataHome = VitalsMachine.DataHome
package typealias Log = VitalsMachine.Log
package typealias LogLevel = VitalsMachine.LogLevel
package typealias ErrorReporting = VitalsMachine.ErrorReporting
package typealias CrashReporter = VitalsMachine.CrashReporter

// Readings.
package typealias HardwareInfo = VitalsMachine.HardwareInfo
package typealias CoreUsage = VitalsMachine.CoreUsage
package typealias MemorySnapshot = VitalsMachine.MemorySnapshot
package typealias MemoryPressure = VitalsMachine.MemoryPressure
package typealias MemoryActivity = VitalsMachine.MemoryActivity
package typealias GPUSnapshot = VitalsMachine.GPUSnapshot
package typealias PowerSnapshot = VitalsMachine.PowerSnapshot
package typealias BatterySnapshot = VitalsMachine.BatterySnapshot
package typealias AdapterInfo = VitalsMachine.AdapterInfo
package typealias DiskHealthSnapshot = VitalsMachine.DiskHealthSnapshot
package typealias DiskIOSnapshot = VitalsMachine.DiskIOSnapshot
package typealias NetworkSnapshot = VitalsMachine.NetworkSnapshot
package typealias NetworkLink = VitalsMachine.NetworkLink
package typealias WiFiInfo = VitalsMachine.WiFiInfo
package typealias Fan = SMC.Fan
package typealias NetworkFormat = VitalsMachine.NetworkFormat

// Applications and uninstall.
package typealias InstalledApp = VitalsMachine.InstalledApp
package typealias Leftover = VitalsMachine.Leftover
package typealias UninstallOutcome = AppUninstaller.Outcome

// Cleanup.
package typealias CleanPlan = VitalsMachine.CleanPlan
package typealias MoleSize = VitalsMachine.MoleSize
package typealias DevProject = DevJunkScanner.Project
package typealias DevArtifact = DevJunkScanner.Artifact

// Sharing.
package typealias DropItem = DropFiles.Item
package typealias ShareFormat = VitalsMachine.ShareFormat

package typealias Sampler = SensorSampler
package typealias Sensor = VitalsMachine.Sensor
package typealias ProcessRow = ProcessSampler.Row
package typealias TopProcess = ProcessSampler.Process
