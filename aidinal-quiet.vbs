Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = "C:\Users\brady\Claude\aidinal"
sh.Run """C:\Users\brady\Claude\aidinal\node_modules\electron\dist\electron.exe"" ""C:\Users\brady\Claude\aidinal"" --background", 1, False
