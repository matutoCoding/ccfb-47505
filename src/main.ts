import { startApp } from './app';
import './styles.css';

startApp().catch((err) => {
  console.error('应用启动失败', err);
  const boot = document.getElementById('boot');
  if (boot) {
    boot.innerHTML =
      '<div class="boot-card"><div class="boot-err">启动失败：' +
      String(err?.message ?? err) +
      '</div><div class="boot-sub">请检查依赖是否安装（npm install）后刷新</div></div>';
  }
});
