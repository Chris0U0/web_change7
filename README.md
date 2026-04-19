# web 端使用步骤

## 环境配置

1. 安装 [nodejs 22.x.x 版本](https://nodejs.org/zh-cn/download)，一路 next 即可；
2. 设置镜像：`npm config set registry https://registry.npmmirror.com`；
3. 安装 `pnpm`： `npm install -g pnpm`；
4. 在 `web` 文件夹下运行 `pnpm install` 安装依赖。

## Develop/Production

### Develop

运行命令：

```bash
# 开发 client 和 server
cd ~/code/web_change3/
pnpm dev:server

# 另开一个终端
cd ~/code/web_change3/client/
pnpm dev
```

更多指令在 `package.json` 的 `scripts` 字段

> wsl 环境下热更新有点问题，client 可在终端输入字符 `r` + 回车更新

### Production

运行命令：

```bash
# 构建 client 和 server 生产环境
cd ~/code/web_change7/
pnpm build
# 只构建 server
pnpm dev:server

# 另开一个终端
# 只构建 client
cd ~/code/web_change7/client/
pnpm preview
```

产物在各自文件下的 `dist` 文件夹中



## 仿真不出结果
1. 仿真材料库地址要改
{project_name}.prop 里面地址改成"/usr/local/share/em_materials/"（公共材料库地址）
2. 仿真文件里要有temp文件夹
