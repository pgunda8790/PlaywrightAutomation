Set objWMIService = GetObject("winmgmts:\\.\root\cimv2")
Set colProcesses = objWMIService.ExecQuery("Select * from Win32_Process where Name='node.exe'")

stopped = False
For Each objProcess in colProcesses
  cmd = objProcess.CommandLine
  If Not IsNull(cmd) Then
    If InStr(cmd, "dashboard\server.js") > 0 Or InStr(cmd, "dashboard/server.js") > 0 Then
      objProcess.Terminate()
      stopped = True
    End If
  End If
Next

If stopped Then
  MsgBox "BU Automation dashboard stopped.", vbInformation, "BU Automation"
Else
  MsgBox "The dashboard wasn't running.", vbInformation, "BU Automation"
End If
