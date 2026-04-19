# HAMMER

## 简介

HAMMER 是一款网格拆分工具，能够把hdfem的网格数据拆分成多个不同的子网格。

## 编译
提前设置好 FEM_REPO_ROOT 这个环境变量，例如临时设置好环境变量语句export FEM_REPO_ROOT="/mnt/g/code/ubuntu/HDU-FEM"，在这里HDU-FEM目录下面的就是从hdfem下载过来的文件（不是只有一个文件夹）

```bash
make 
```

编译成功后，可执行文件将位于 `bin` 目录下。

## 使用指南

### 使用示例

#### 按照object划分(按照.grp e.g.0.001	2(<-按这个分))

```bash
HAMMER project_name object
```

#### 按照METIS划分(三个数字：用户自己设定数字)

```bash
# 把网格划分成5份
HAMMER project_name 5
```

#### 按照METIS划分且有exclude(可以不做)

```bash
# 把边界条件是 3 的面的tetra找出来，tetra中有一个点到这些面上的点距离小于0.05找出，合成一个子网格
# 利用METIS把网格划分成5份，满足上一条件的除外
# 网格一共共分成6份
HAMMER project_name 5 exclude 3 0.05
```

#### 按照grid划分(三个数字：用户自己设定数字)

```bash
# 根据网格的x，y，z分别把间距等分成2,3,4份，把网格划分成24份
HAMMER project_name gird 2 3 4
```

#### 按照grid划分且有exclude(可以不做)

```bash
# 把边界条件是 2 的面的tetra找出来，tetra中有一个点到这些面上的点距离小于0.01找出，合成一个子网格
# 然后把网格的x，y，z分别把间距等分成2,3,4份，把网格划分成24份，满足上一条件的网格除外
# 网格一共分成了25份
HAMMER project_name gird 2 3 4 exclude 2 0.01
```

#### 按照axis划分(三个数字：用户自己设定数字)

```bash
# 利用坐标轴为法向量的平面，对网格进行划分
# 如 x 2 0.1 0.2 表示把有两个yoz平面，位置分别为0.1,0.2，把网格划分成3份
# 其他平面同理，也可组合使用
HAMMER project_name axis x 2 0.1 0.2 y 2 0.1 0.2
```

#### 结果文件

```
最后会生成一下结果文件：
{project_name}_partition{0}.node 
{project_name}_partition{0}.tertra
{project_name}_partition{0}.bcmap
{project_name}_partition{1}.node 
{project_name}_partition{1}.tetra 
{project_name}_partition{1}.bcmp
...
{project_name}.domain 
```
