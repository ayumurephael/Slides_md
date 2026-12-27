using System;
using System.Drawing;
using System.Windows.Forms;

namespace SlidesMD
{
    internal sealed class SetupForm : Form
    {
        private static readonly Color Paper = Color.FromArgb(250, 248, 242);
        private static readonly Color Ink = Color.FromArgb(33, 59, 52);
        private static readonly Color Muted = Color.FromArgb(82, 92, 83);
        private static readonly Color Rust = Color.FromArgb(149, 61, 35);
        private static readonly Color Line = Color.FromArgb(206, 206, 190);

        private readonly Installer installer;
        private InstallStatus displayed;
        private readonly int unit;
        private readonly TableLayoutPanel page;
        private readonly Label status, detail;
        private readonly Button primary, rollback, remove, refresh;

        internal SetupForm(Installer installer)
        {
            this.installer = installer;
            Text = "Slides MD · PowerPoint 加载项";
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Paper;
            ForeColor = Ink;
            Font = new Font(SystemFonts.MessageBoxFont.FontFamily, 10f);
            AutoScaleMode = AutoScaleMode.Font;
            AutoScroll = true;
            unit = Font.Height;
            Padding = new Padding(2 * unit, unit, 2 * unit, unit);
            ClientSize = new Size(40 * unit, 28 * unit);
            MinimumSize = SizeFromClientSize(new Size(24 * unit, 16 * unit));

            page = Column(Paper);
            page.Dock = DockStyle.Top;
            var header = Row();
            header.Controls.Add(Caption("Slides", new Font("Cambria", 27, FontStyle.Bold), Ink));
            header.Controls.Add(Caption("MD", new Font("Cambria", 27, FontStyle.Italic), Rust));
            page.Controls.Add(header);
            page.Controls.Add(Caption("Microsoft 365 PowerPoint   /   Windows   ·   托管版 " +
                installer.PackageVersion, Font, Muted));

            var heading = new Font(Font, FontStyle.Bold);
            var card = Column(Color.FromArgb(239, 238, 227));
            card.Margin = new Padding(0, unit, 0, unit);
            card.Padding = new Padding(unit);
            status = Caption("", heading, Ink);
            detail = Caption("", Font, Muted);
            detail.Margin = new Padding(0, unit / 3, 0, 0);
            card.Controls.Add(status);
            card.Controls.Add(detail);
            page.Controls.Add(card);

            var actions = Row();
            primary = ActionButton("安装", Ink, true);
            rollback = ActionButton("回退清单", Ink, false);
            remove = ActionButton("卸载", Rust, false);
            refresh = ActionButton("刷新状态", Ink, false);
            primary.Click += delegate { Confirm((string)primary.Tag, primary.Text); };
            rollback.Click += delegate { Confirm("Rollback", rollback.Text); };
            remove.Click += delegate { Confirm("Remove", remove.Text); };
            refresh.Click += delegate { RefreshStatus(); };
            actions.Controls.AddRange(new Control[] { primary, rollback, remove, refresh });
            page.Controls.Add(actions);

            page.Controls.Add(Caption("仅对当前 Windows 用户生效。操作前请保存文稿并退出 PowerPoint。", Font, Muted));
            page.Controls.Add(new Panel {
                BackColor = Line, Height = 1, Dock = DockStyle.Top, Margin = new Padding(0, unit, 0, unit)
            });
            page.Controls.Add(Caption("如何打开编辑器", heading, Rust));
            var route = Caption("开始 → 加载项 → 开发人员加载项 → Slides MD", heading, Ink);
            route.Margin = new Padding(0, unit / 2, 0, unit / 2);
            page.Controls.Add(route);
            page.Controls.Add(Caption("首次打开演示文稿时，按上方路径选择加载项。以后在功能区点击「Slides MD → 打开编辑器」即可。使用时需要联网。", Font, Muted));
            Controls.Add(page);
            RefreshStatus();
        }

        protected override void OnLoad(EventArgs e)
        {
            base.OnLoad(e);
            var area = Screen.FromControl(this).WorkingArea.Size;
            Width = Math.Min(Width, area.Width);
            // Measure with the actual client width. Unconstrained PreferredSize
            // counts a wrapping instruction as one line and clips the last row.
            PerformLayout();
            int content = page.GetPreferredSize(new Size(ClientSize.Width - Padding.Horizontal, 0)).Height;
            Height = Math.Min(SizeFromClientSize(new Size(ClientSize.Width,
                Math.Max(page.Height, content) + Padding.Vertical + unit)).Height, area.Height);
            CenterToScreen();
        }

        private static TableLayoutPanel Column(Color color)
        {
            var panel = new TableLayoutPanel {
                AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, Dock = DockStyle.Fill,
                ColumnCount = 1, Margin = Padding.Empty, BackColor = color
            };
            panel.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            return panel;
        }

        private static FlowLayoutPanel Row()
        {
            return new FlowLayoutPanel {
                AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink,
                Margin = Padding.Empty, Dock = DockStyle.Fill, WrapContents = true
            };
        }

        private static Label Caption(string text, Font font, Color color)
        {
            return new Label {
                Text = text, Font = font, ForeColor = color, UseMnemonic = false,
                AutoSize = true, Dock = DockStyle.Fill, Margin = Padding.Empty
            };
        }

        private Button ActionButton(string text, Color color, bool solid)
        {
            var button = new Button {
                Text = text, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink,
                FlatStyle = FlatStyle.Flat, BackColor = solid ? color : Paper,
                ForeColor = solid ? Color.White : color, Cursor = Cursors.Hand,
                Padding = new Padding(unit, unit / 3, unit, unit / 3),
                Margin = new Padding(0, 0, unit / 2, unit / 2)
            };
            button.FlatAppearance.BorderColor = solid ? color : Line;
            button.EnabledChanged += delegate {
                button.BackColor = !button.Enabled ? Color.FromArgb(235, 234, 227) : solid ? color : Paper;
                button.FlatAppearance.BorderColor = button.Enabled && solid ? color : Line;
            };
            button.FlatAppearance.MouseOverBackColor = solid
                ? Color.FromArgb(53, 89, 77) : Color.FromArgb(239, 238, 227);
            return button;
        }

        private void RefreshStatus()
        {
            displayed = null;
            primary.Enabled = rollback.Enabled = remove.Enabled = false;
            try
            {
                var state = installer.Status();
                displayed = state;
                bool older = state.Installed && state.Version != null &&
                    state.Version.CompareTo(installer.PackageVersion) > 0;
                status.ForeColor = Ink;
                status.Text = state.Installed ? "已安装   ·   " + state.Version : "尚未安装托管版";
                detail.Text = !state.Installed ? "安装后可直接在 PowerPoint 中使用 Slides MD。"
                    : older ? "已安装的清单比此安装包更新。"
                    : state.Current ? "当前清单与安装包一致。"
                    : "可更新至此安装包中的清单。";
                if (state.CanRollback) detail.Text += "  上一份清单 " + state.PreviousVersion;
                primary.Tag = state.Installed ? "Update" : "Install";
                primary.Text = state.Current ? "版本一致" : state.Installed ? "更新" : "安装";
                primary.Enabled = !state.Installed || (!state.Current && !older);
                rollback.Enabled = state.Installed && state.CanRollback;
                remove.Enabled = state.Installed;
            }
            catch (Exception error)
            {
                status.ForeColor = Rust;
                status.Text = "无法确认注册状态";
                detail.Text = error.Message;
            }
        }

        private void Confirm(string action, string label)
        {
            if (displayed == null) return;
            string message = action == "Remove" ? "确定卸载托管版加载项？文稿和本机备份会保留。"
                : action == "Rollback" ? "确定恢复清单 " + displayed.PreviousVersion + "？托管网站的功能版本不会回退。"
                : "确定为当前用户" + label + " Slides MD " + installer.PackageVersion + "？";
            if (MessageBox.Show(this, message, label + " · Slides MD", MessageBoxButtons.YesNo,
                MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
            try
            {
                UseWaitCursor = true;
                installer.Apply(action, displayed);
                UseWaitCursor = false;
                MessageBox.Show(this, label + "完成。重新打开 PowerPoint 后生效。", "Slides MD",
                    MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
            catch (Exception error)
            {
                UseWaitCursor = false;
                MessageBox.Show(this, error.Message, label + "失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
            finally { RefreshStatus(); }
        }
    }
}
