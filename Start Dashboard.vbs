Set objShell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
objShell.CurrentDirectory = scriptDir

' 0 = run node completely hidden, no console window
objShell.Run "cmd /c node dashboard\server.js", 0, False

' give the server a moment to start listening before opening the browser
WScript.Sleep 1500
objShell.Run "http://localhost:5175", 1, False
