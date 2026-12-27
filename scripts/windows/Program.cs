using System;
using System.Reflection;
using System.Windows.Forms;

[assembly: AssemblyTitle("Slides MD")]
[assembly: AssemblyDescription("Slides MD for Microsoft 365 PowerPoint")]
[assembly: AssemblyProduct("Slides MD")]

namespace SlidesMD
{
    static class Program
    {
        [STAThread]
        static int Main(string[] args)
        {
            try
            {
                var installer = new Installer();
                if (args.Length == 0)
                {
                    Application.EnableVisualStyles();
                    Application.SetCompatibleTextRenderingDefault(false);
                    Application.Run(new SetupForm(installer));
                    return 0;
                }
                if (args.Length != 1) return 2;
                switch (args[0])
                {
                    case "--verify":
                        return installer.PackageVersion.Equals(Assembly.GetExecutingAssembly().GetName().Version) ? 0 : 1;
                    case "--status": return installer.Status().Current ? 0 : 3;
                    case "--install": installer.Apply("Install"); break;
                    case "--update": installer.Apply("Update"); break;
                    case "--rollback": installer.Apply("Rollback"); break;
                    case "--remove": installer.Apply("Remove"); break;
                    default: return 2;
                }
                return 0;
            }
            catch (Exception error)
            {
                if (args.Length == 0) MessageBox.Show(error.Message, "Slides MD", MessageBoxButtons.OK, MessageBoxIcon.Error);
                else Console.Error.WriteLine(error.Message);
                return 1;
            }
        }
    }
}
