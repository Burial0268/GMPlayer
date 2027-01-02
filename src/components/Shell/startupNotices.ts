import { appInfo } from "@/utils/app/appInfo";

const { VITE_ANN_TITLE, VITE_ANN_CONTENT, VITE_ANN_DURATION, VITE_SITE_TITLE } = import.meta.env;

/** The deployment's own announcement, and the notice in the console. */
export const showStartupNotices = () => {
  if (VITE_ANN_TITLE && VITE_ANN_CONTENT) {
    $notification.info({
      content: VITE_ANN_TITLE,
      meta: VITE_ANN_CONTENT,
      duration: Number(VITE_ANN_DURATION),
    });
  }
  console.info(
    `%c${VITE_SITE_TITLE} %c \n\n版本: ${appInfo.version}\n作者: ${appInfo.author}\n作者主页: ${appInfo.home}\nGitHub: ${appInfo.github}`,
    "color:#f55e55;font-size:26px;font-weight:bold;",
    "font-size:16px",
  );
  console.info(
    "若站点出现异常，可尝试在下方输入 %c$cleanAll()%c 然后按回车来重置",
    "background: #eaeffd;color:#f55e55;padding: 4px 6px;border-radius:8px;",
    "background:unset;color:unset;",
  );
};
