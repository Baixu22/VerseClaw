"""One Toolhelp snapshot, then inexpensive process counters through limited-query handles."""

import ctypes
from ctypes import wintypes


class Entry(ctypes.Structure):
    _fields_ = [("size", wintypes.DWORD), ("usage", wintypes.DWORD), ("pid", wintypes.DWORD),
                ("heap", ctypes.c_size_t), ("module", wintypes.DWORD), ("threads", wintypes.DWORD),
                ("parent", wintypes.DWORD), ("priority", wintypes.LONG), ("flags", wintypes.DWORD),
                ("name", wintypes.WCHAR * 260)]


class Memory(ctypes.Structure):
    _fields_ = [("size", wintypes.DWORD), ("faults", wintypes.DWORD)] + [
        (name, ctypes.c_size_t) for name in ("peakWorking", "working", "peakPaged", "paged",
                                            "peakNonPaged", "nonPaged", "pagefile", "peakPagefile", "private")]


class IO(ctypes.Structure):
    _fields_ = [(name, ctypes.c_ulonglong) for name in
                ("readOps", "writeOps", "otherOps", "readBytes", "writeBytes", "otherBytes")]


def process_snapshot():
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    psapi = ctypes.WinDLL("psapi", use_last_error=True)
    kernel.CreateToolhelp32Snapshot.argtypes = [wintypes.DWORD, wintypes.DWORD]
    kernel.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
    for name in ("Process32FirstW", "Process32NextW"):
        function = getattr(kernel, name)
        function.argtypes = [wintypes.HANDLE, ctypes.POINTER(Entry)]
        function.restype = wintypes.BOOL
    kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel.GetProcessTimes.argtypes = [wintypes.HANDLE] + [ctypes.POINTER(ctypes.c_ulonglong)] * 4
    kernel.GetProcessTimes.restype = wintypes.BOOL
    kernel.GetProcessIoCounters.argtypes = [wintypes.HANDLE, ctypes.POINTER(IO)]
    kernel.GetProcessIoCounters.restype = wintypes.BOOL
    psapi.GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.POINTER(Memory), wintypes.DWORD]
    psapi.GetProcessMemoryInfo.restype = wintypes.BOOL
    snapshot = kernel.CreateToolhelp32Snapshot(2, 0)
    if snapshot == ctypes.c_void_p(-1).value:
        raise ctypes.WinError(ctypes.get_last_error())
    entries = []
    try:
        entry = Entry()
        entry.size = ctypes.sizeof(entry)
        success = kernel.Process32FirstW(snapshot, ctypes.byref(entry))
        while success:
            item = {"pid": entry.pid, "name": entry.name, "parentPid": entry.parent, "createdAt": None,
                    "rssBytes": 0, "commitBytes": 0, "cpuSeconds": 0, "readBytes": 0, "writeBytes": 0}
            handle = kernel.OpenProcess(0x1000, False, entry.pid)
            if handle:
                try:
                    created, exited, system, user = [ctypes.c_ulonglong() for _ in range(4)]
                    if kernel.GetProcessTimes(handle, ctypes.byref(created), ctypes.byref(exited), ctypes.byref(system), ctypes.byref(user)):
                        item["createdAt"] = created.value / 10000000 - 11644473600
                        item["cpuSeconds"] = (user.value + system.value) / 10000000
                    memory = Memory()
                    memory.size = ctypes.sizeof(memory)
                    if psapi.GetProcessMemoryInfo(handle, ctypes.byref(memory), memory.size):
                        item.update(rssBytes=memory.working, commitBytes=memory.private)
                    io = IO()
                    if kernel.GetProcessIoCounters(handle, ctypes.byref(io)):
                        item.update(readBytes=io.readBytes, writeBytes=io.writeBytes)
                finally:
                    kernel.CloseHandle(handle)
            entries.append(item)
            success = kernel.Process32NextW(snapshot, ctypes.byref(entry))
        if ctypes.get_last_error() != 18:  # ERROR_NO_MORE_FILES
            raise ctypes.WinError(ctypes.get_last_error())
    finally:
        kernel.CloseHandle(snapshot)
    return entries
