# 目录

src
|—— components：ui 组件
| |—— ui：自动生成的组件，不需要修改
| |—— app-sidebar.tsx：侧边栏 ui 和功能
| |—— DirectoryPicker.tsx：选择文件夹功能
| |—— Header.tsx：顶部栏 ui 和功能
| |—— LinePlot.tsx：顶部栏绘图 ui
| |—— Params.tsx：侧边栏选择仿真参数的 ui 和功能
| |—— Simulation.tsx：顶部栏仿真结果 ui
| |—— ThreeModel.tsx：展示 three.js 的模型
|—— lib：工具类
| |—— chart.ts：Chart.js 实例
| |—— colors.tsx：常见的颜色，用于模型不同面的颜色展示
| |—— performance-test.ts：性能测试，导出图表
| |—— three.tsx：ThreeModel.tex 中的一些方法
| |—— uilts.ts：一些工具函数
|—— store：全局变量存储
| |—— file.ts：存储 DirectoryPicker.tsx 导入的文件
| |—— simulation.ts：存储 Params.tsx 的仿真参数
