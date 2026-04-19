import os
import subprocess
import argparse

# 设置命令行参数解析
parser = argparse.ArgumentParser(description='Frequency sweep simulation.')
parser.add_argument('--start_freq', type=int, required=True, help='Start frequency in MHz')
parser.add_argument('--end_freq', type=int, required=True, help='End frequency in MHz')
parser.add_argument('--step', type=int, required=True, help='Frequency step in MHz')
parser.add_argument('--project_name', type=str, required=True, help='Project name')

args = parser.parse_args()

# 从命令行参数中获取频率范围和项目名称
start_freq = args.start_freq
end_freq = args.end_freq
step = args.step
project_name = args.project_name

# 输出文件
output_file = f"{project_name}_sweep.spar"

# 确保输出文件是空的
if os.path.exists(output_file):
    os.remove(output_file)

# 循环遍历频率
for freq in range(start_freq, end_freq + 1, step):
    print(f"Running simulation for frequency: {freq} MHz")
    
    # 调用 hdfem 程序
    command = f"$FEM_REPO_ROOT/bin/hdfem-g -n {project_name} -f {freq}"
    subprocess.run(command, shell=True)
    
    # 合并结果
    spar_file = f"{project_name}_block0.spar"
    if os.path.exists(spar_file):

        processed_data = ""  # 初始化字符串

        with open(spar_file, 'r') as f:
            lines = f.readlines()  # 读取所有行

        # 处理每一行，提取所需的数据
        for i, line in enumerate(lines):
            values = line.strip().split()  # 去掉行末的换行符，并按空格分割
            if i == 0:  # 第一行，提取频率
                processed_data += values[0]  # 添加频率
            elif len(values) >= 4:  # 确保至少有四个值
                # 提取频率后的值
                other_values = ' '.join(values[2:])  # 取出第二个值后的所有值
                processed_data += f" {other_values}"  # 添加到字符串中，前面加一个空格

        # 将处理后的数据写入输出文件
        with open(output_file, 'a') as f:
            f.write(processed_data + "\n")  # 每次写入后换行
        #processed_data = ""  # 初始化字符串

        print(f"Processed data written to {output_file}")

    else:
        print(f"Warning: {spar_file} not found for frequency {freq} MHz")
    
print("Frequency sweep completed.")
