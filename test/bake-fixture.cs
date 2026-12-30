// SPDX-License-Identifier: MIT
// Test-only equivalent of the POSIX bake process fixtures on Windows.
using System;
using System.IO;
using System.Threading;

static class BakeFixture {
    public static int Main(string[] args) {
        string exe = typeof(BakeFixture).Assembly.Location;
        string root = Path.Combine(Path.GetDirectoryName(exe), "..");
        switch (File.ReadAllText(exe + ".mode")) {
            case "python-probe":
                if (args.Length > 0 && args[0] == "--version") Console.Error.WriteLine("Python 3.12.1");
                else Console.WriteLine("not-json");
                return 0;
            case "brush-probe": return 1;
            case "ffmpeg-probe":
                Console.WriteLine("ffmpeg version 7.1");
                return 0;
            case "map":
                Directory.CreateDirectory("sparse/0");
                foreach (string path in Directory.GetFiles(Path.Combine(root, "fixtures")))
                    File.Copy(path, Path.Combine("sparse/0", Path.GetFileName(path)), true);
                Console.WriteLine("mapanything ok");
                return 0;
            case "brush":
                File.Copy(Path.Combine(root, "sample.ply"), "brush-out/room.ply", true);
                Console.WriteLine("brush stdout");
                Console.Error.WriteLine("brush stderr");
                Thread.Sleep(650);
                return 0;
            case "slow":
                Thread.Sleep(10000);
                return 0;
            default: throw new ArgumentException("Unknown bake fixture mode");
        }
    }
}
