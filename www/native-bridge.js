import { App } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';
import { SplashScreen } from '@capacitor/splash-screen';
import { Share } from '@capacitor/share';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';

async function configureNativeChrome() {
  try { await StatusBar.setStyle({ style: Style.Light }); } catch { /* OS-owned appearance. */ }
  try { await StatusBar.setBackgroundColor({ color: '#061a14' }); } catch { /* Edge-to-edge OS behavior. */ }
  try { await SplashScreen.hide({ fadeOutDuration: 200 }); } catch { /* Auto-hide is configured natively. */ }
}

let lastBackPress = 0;
function showExitHint() {
  const toast = document.getElementById('toast');
  if (!toast) return;
  toast.textContent = 'اضغط رجوع مرة أخرى للخروج';
  toast.classList.add('show');
  window.setTimeout(() => toast.classList.remove('show'), 1600);
}

App.addListener('backButton', async () => {
  const modal = document.getElementById('modal-backdrop');
  if (modal && !modal.hidden) {
    const resume = modal.querySelector('[data-action="resume-quiz"]');
    const close = modal.querySelector('[data-action="close-modal"]');
    if (resume) resume.click();
    else if (close) close.click();
    else modal.hidden = true;
    return;
  }
  const activeScreen = document.querySelector('.screen.active')?.id;
  if (activeScreen === 'screen-quiz') {
    document.querySelector('[data-action="quit-quiz"]')?.click();
    return;
  }
  if (activeScreen && activeScreen !== 'screen-home') {
    document.querySelector('[data-action="home"]')?.click();
    return;
  }
  const now = Date.now();
  if (now - lastBackPress < 1800) { await App.exitApp(); return; }
  lastBackPress = now;
  showExitHint();
});

App.addListener('appStateChange', ({ isActive }) => {
  window.dispatchEvent(new Event(isActive ? 'rafiq:native-resume' : 'rafiq:native-pause'));
});

window.FursanNativeShare = async ({ title, text }) => Share.share({ title, text, dialogTitle: title });
window.FursanHaptics = {
  tap: () => Haptics.impact({ style: ImpactStyle.Light }),
  success: () => Haptics.notification({ type: NotificationType.Success }),
  warning: () => Haptics.notification({ type: NotificationType.Warning })
};

void configureNativeChrome();
