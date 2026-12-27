using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Xml;
using Microsoft.Win32;

namespace SlidesMD
{
    internal sealed class InstallStatus
    {
        internal Version Version, PreviousVersion;
        internal byte[] Active, Previous;
        internal bool Installed { get { return Active != null; } }
        internal bool CanRollback { get { return Previous != null; } }
        internal bool Current;
    }

    // Compatible with the existing hosted-v1 receipt. Never adopt a development
    // registration, replace another manifest or touch the trusted root store.
    internal sealed class Installer
    {
        internal const string Id = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";
        const string Site = "https://ayumurephael.github.io/Slides_md/";
        const string Key = @"Software\Microsoft\Office\16.0\WEF\Developer";
        readonly string directory, manifest, previous, receipt;
        readonly byte[] package;
        internal readonly Version PackageVersion;

        internal Installer()
        {
            string root = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            if (String.IsNullOrWhiteSpace(root) || !Path.IsPathRooted(root))
                throw new IOException("找不到本机应用数据目录。");
            directory = Path.Combine(root, "SlidesMD");
            manifest = Path.Combine(directory, "manifest.xml");
            previous = Path.Combine(directory, "previous.xml");
            receipt = Path.Combine(directory, "hosted-v1.txt");
            using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("SlidesMD.Manifest"))
            using (var data = new MemoryStream())
            {
                if (stream == null) throw new IOException("安装包缺少部署清单。");
                stream.CopyTo(data);
                package = data.ToArray();
            }
            PackageVersion = Validate(package);
        }

        static Version Validate(byte[] bytes)
        {
            if (bytes.Length > 131072) throw new InvalidDataException("部署清单过大。");
            var xml = new XmlDocument { XmlResolver = null };
            var settings = new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null };
            using (var data = new MemoryStream(bytes))
            using (var reader = XmlReader.Create(data, settings)) xml.Load(reader);
            var ns = new XmlNamespaceManager(xml.NameTable);
            ns.AddNamespace("a", "http://schemas.microsoft.com/office/appforoffice/1.1");
            ns.AddNamespace("bt", "http://schemas.microsoft.com/office/officeappbasictypes/1.0");
            if (xml.SelectNodes("/a:OfficeApp/a:Id[text()='" + Id + "']", ns).Count != 1 ||
                xml.SelectNodes("/a:OfficeApp/a:Hosts/a:Host[@Name='Presentation']", ns).Count != 1 ||
                xml.SelectNodes("/a:OfficeApp/a:DefaultSettings/a:SourceLocation[@DefaultValue='" + Site + "taskpane.html']", ns).Count != 1 ||
                xml.SelectNodes("//bt:Url[@id='Taskpane.Url' and @DefaultValue='" + Site + "taskpane.html']", ns).Count != 1)
                throw new InvalidDataException("部署清单的加载项、宿主或网站地址不匹配。");
            foreach (XmlAttribute attr in xml.SelectNodes("//@DefaultValue"))
            {
                Uri address;
                if (Uri.TryCreate(attr.Value, UriKind.Absolute, out address) &&
                    !address.AbsoluteUri.StartsWith(Site, StringComparison.Ordinal) &&
                    address.AbsoluteUri != Site.TrimEnd('/'))
                    throw new InvalidDataException("清单含有预期网站之外的地址。");
            }
            return Version.Parse(xml.SelectSingleNode("/a:OfficeApp/a:Version", ns).InnerText);
        }

        static string Hash(byte[] bytes)
        {
            if (bytes == null) return "-";
            using (var sha = SHA256.Create()) return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", "");
        }

        static byte[] Proof(byte[] active, byte[] prior)
        {
            return Encoding.ASCII.GetBytes(Id + " " + Hash(active) + " " + Hash(prior));
        }

        static bool Exists(string path, bool folder)
        {
            try
            {
                FileAttributes flags = File.GetAttributes(path);
                if (flags.HasFlag(FileAttributes.ReparsePoint) || flags.HasFlag(FileAttributes.Directory) != folder)
                    throw new IOException("安装路径存在链接或类型异常，请检查 " + path);
                return true;
            }
            catch (FileNotFoundException) { return false; }
            catch (DirectoryNotFoundException) { return false; }
        }

        static byte[] Read(string path)
        {
            if (!Exists(path, false)) return null;
            if (new FileInfo(path).Length > 131072) throw new IOException("本地清单或回执大小异常。");
            return File.ReadAllBytes(path);
        }

        bool Registered(RegistryKey key)
        {
            if (key == null) return false;
            var names = key.GetValueNames();
            bool exists = names.Contains(Id, StringComparer.OrdinalIgnoreCase);
            if (names.Contains("{" + Id + "}", StringComparer.OrdinalIgnoreCase) || (exists &&
                (key.GetValueKind(Id) != RegistryValueKind.String ||
                !String.Equals(key.GetValue(Id, null, RegistryValueOptions.DoNotExpandEnvironmentNames) as string,
                               manifest, StringComparison.OrdinalIgnoreCase))))
                throw new InvalidOperationException("已检测到其他位置的 Slides MD。请先从原位置移除注册，再安装托管版。");
            return exists;
        }

        internal InstallStatus Status()
        {
            Exists(directory, true);
            bool installed;
            using (var key = Registry.CurrentUser.OpenSubKey(Key)) installed = Registered(key);
            byte[] active = Read(manifest), prior = Read(previous), proof = Read(receipt);
            if (!installed && active == null && prior == null && proof == null) return new InstallStatus();
            if (!installed || active == null || proof == null || !Proof(active, prior).SequenceEqual(proof))
                throw new IOException("注册、文件或安装回执不一致。已停止操作，请检查本机 SlidesMD 目录。");
            return new InstallStatus { Active = active, Previous = prior,
                PreviousVersion = prior == null ? null : Validate(prior),
                Version = Validate(active), Current = active.SequenceEqual(package) };
        }

        // Compare before each change and never follow a link to an unexpected target.
        static void Replace(string path, byte[] before, byte[] after)
        {
            byte[] current = Read(path);
            if (!Object.Equals(current, before) && (current == null || before == null || !current.SequenceEqual(before)))
                throw new IOException("操作期间安装文件发生变化。请刷新状态。");
            if (after == null)
            {
                if (current != null) File.Delete(path);
                return;
            }
            string temp = Path.Combine(Path.GetDirectoryName(path), Guid.NewGuid().ToString("N") + ".tmp");
            try
            {
                using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                    stream.Write(after, 0, after.Length);
                if (current == null) File.Move(temp, path);
                else File.Replace(temp, path, null);
            }
            finally { if (File.Exists(temp)) File.Delete(temp); }
        }

        void Commit(InstallStatus old, byte[] next)
        {
            byte[] prior = next == null ? null : old.Active;
            byte[] proof = next == null ? null : Proof(next, prior);
            byte[] oldProof = old.Installed ? Proof(old.Active, old.Previous) : null;
            if (next != null) Directory.CreateDirectory(directory);
            Exists(directory, true);
            var undo = new System.Collections.Generic.Stack<Action>();
            Action<string,byte[],byte[]> change = (path, before, after) => {
                Replace(path, before, after);
                undo.Push(() => Replace(path, after, before));
            };
            try
            {
                change(previous, old.Previous, prior);
                change(manifest, old.Active, next);
                change(receipt, oldProof, proof);
                using (var key = old.Installed ? Registry.CurrentUser.OpenSubKey(Key, next == null) :
                    Registry.CurrentUser.CreateSubKey(Key))
                {
                    if (Registered(key) != old.Installed) throw new IOException("注册已变化，请刷新后重试。");
                    if (!old.Installed) key.SetValue(Id, manifest, RegistryValueKind.String);
                    else if (next == null) key.DeleteValue(Id, true);
                }
            }
            catch
            {
                bool restored = true;
                while (undo.Count > 0) try { undo.Pop()(); } catch { restored = false; }
                if (!restored) throw new IOException("安装中断且部分文件无法还原，请检查 " + directory);
                throw;
            }
        }

        internal void Apply(string action, InstallStatus confirmed = null)
        {
            using (var gate = new Mutex(false, @"Local\SlidesMD-Hosted-Installer"))
            {
                try { if (!gate.WaitOne(0)) throw new IOException("另一个安装操作正在进行。"); }
                catch (AbandonedMutexException) { /* Revalidate all files below. */ }
                try
                {
                    var old = Status();
                    if (confirmed != null && (Hash(confirmed.Active) != Hash(old.Active) ||
                        Hash(confirmed.Previous) != Hash(old.Previous)))
                        throw new IOException("安装状态已变化，请核对版本后重试。");
                    byte[] next;
                    switch (action)
                    {
                        case "Remove": if (!old.Installed) return; next = null; break;
                        case "Rollback":
                            if (!old.CanRollback) throw new IOException("没有可回退的清单。");
                            next = old.Previous;
                            break;
                        case "Install":
                        case "Update":
                            if (old.Current) return;
                            if ((action == "Update") != old.Installed)
                                throw new IOException("安装状态已变化，请刷新后选择安装或更新。");
                            if (old.Installed && old.Version > PackageVersion)
                                throw new IOException("本机已安装更高版本。请下载最新安装器。");
                            next = package;
                            break;
                        default: throw new ArgumentException("无法识别操作。");
                    }
                    var running = Process.GetProcessesByName("POWERPNT");
                    foreach (var process in running) process.Dispose();
                    if (running.Length > 0) throw new IOException("请先保存文稿并完全退出 PowerPoint，然后重试。");
                    Commit(old, next);
                }
                finally { gate.ReleaseMutex(); }
            }
        }
    }
}
