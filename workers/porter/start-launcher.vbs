Option Explicit

Dim shell, files, toolsFolder, launcherPath
Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")

toolsFolder = files.GetParentFolderName(WScript.ScriptFullName)
launcherPath = files.BuildPath(toolsFolder, "launcher.mjs")
If Not files.FileExists(launcherPath) Then
  WScript.Quit 1
End If

shell.CurrentDirectory = toolsFolder
shell.Run "node.exe " & Chr(34) & launcherPath & Chr(34), 0, False
