"""
    This script performs a frequency sweep for hdfem_ps without MPI parallelization.
    Multiple frequency points can be fired simultaneously.
    After each frequency run, a merge_sol is also triggered.
    Optionally, it can store result files in $work_base_dir/result_files/freq_$i, i=1,2,3,...
"""

import os
import sys
import subprocess
import argparse
import numpy as np
import time
import shutil
import queue
import tarfile
import threading
from concurrent.futures import ThreadPoolExecutor

issue_warning_if_freq_pts_greater_than = 499
result_collection_filename = 'result_collection_list.txt'
result_collection_dir_name = 'result_files'

def extract_and_process_results(thread_work_dir, project_name, freq):
    """
    Extract results from Cpu_0.tar.gz and process the .spar file.
    Returns the processed data string or None if processing fails.
    """
    results_dir = os.path.join(thread_work_dir, "Results")
    cpu_tar_path = os.path.join(results_dir, "Cpu_0.tar.gz")
    
    if not os.path.exists(cpu_tar_path):
        print(f"Warning: Cpu_0.tar.gz not found for frequency {freq} MHz")
        return None
    
    try:
        # Extract tar.gz file
        with tarfile.open(cpu_tar_path, 'r:gz') as tar:
            tar.extractall(path=results_dir)
        
        # Remove the tar.gz file
        os.remove(cpu_tar_path)
        
        cpu_dir = os.path.join(results_dir, "Cpu_0")
        
        if not os.path.exists(cpu_dir):
            print(f"Warning: Cpu_0 directory not found for frequency {freq} MHz")
            return None
        
        sol_dir = os.path.join(cpu_dir, 'Solution')
        if not os.path.exists(sol_dir):
            print(f"Warning: Solution directory not found for frequency {freq} MHz")
            return None
        
        # Now copy sol_dir to thread_work_dir
        dest_sol_dir = os.path.join(thread_work_dir, 'Solution')
        if os.path.exists(dest_sol_dir):
            shutil.rmtree(dest_sol_dir)
        shutil.copytree(sol_dir, dest_sol_dir)
        
        # Run merge_sol command
        merge_command = f"merge_sol -n {project_name} --spar"
        process = subprocess.run(merge_command, shell=True, cwd=thread_work_dir, 
                               capture_output=True, text=True)
        
        if process.returncode != 0:
            print(f"Warning: merge_sol failed for frequency {freq} MHz")
            print(f"STDERR: {process.stderr}")
            return None
        
        # Read the generated .spar file
        spar_file_path = os.path.join(thread_work_dir, f"{project_name}.spar")
        if os.path.exists(spar_file_path):
            with open(spar_file_path, 'r') as f:
                return f.read().strip()
        else:
            print(f"Warning: {project_name}.spar not found for frequency {freq} MHz")
            return None
            
    except Exception as e:
        print(f"Error processing results for frequency {freq} MHz: {e}")
        return None

def worker_thread_process_from_queue(freq_queue, thread_id_suffix, exe_path, project_name, 
                                   tolerance, base_work_dir, store_files):
    """
    Each worker thread fetches frequencies from the shared queue and processes them sequentially
    within its own dedicated directory.
    
    Args:
        freq_queue (queue.Queue): The shared queue holding frequencies to process.
        thread_id_suffix (str): A unique suffix for this thread's working directory.
        exe_path (str): Path to the hdfem_ps executable.
        project_name (str): Project name.
        tolerance (str): Solver convergence criteria.
        base_work_dir (str): The main working directory.
        
    Returns:
        list: A list of tuples, where each tuple is (frequency, processed_data_string or None).
    """
    thread_work_dir = os.path.join(base_work_dir, f"thread_q_dir_{thread_id_suffix}")
    results_for_this_thread = []

    if os.path.exists(thread_work_dir):
        shutil.rmtree(thread_work_dir)
    os.makedirs(thread_work_dir, exist_ok=True)
    
    # Create Results directory
    results_dir = os.path.join(thread_work_dir, "Results")
    os.makedirs(results_dir, exist_ok=True)

    # Copy all necessary files from base directory
    try:
        for item in os.listdir(base_work_dir):
            if item.startswith("thread_q_dir_") or item == result_collection_dir_name:
                continue  # Skip other thread directories and result_files directory
            source_path = os.path.join(base_work_dir, item)
            dest_path = os.path.join(thread_work_dir, item)
            
            # Skip if destination already exists (shouldn't happen after rmtree, but just in case)
            if os.path.exists(dest_path):
                if os.path.isdir(dest_path):
                    shutil.rmtree(dest_path)
                else:
                    os.remove(dest_path)
            
            if os.path.isfile(source_path):
                # Copy all files (including parameters, .domain, etc.)
                shutil.copy2(source_path, dest_path)
            elif os.path.isdir(source_path):
                # Copy all directories (Block0-Block8, TriangleMesh, etc.)
                try:
                    shutil.copytree(source_path, dest_path)
                except OSError as e:
                    # If directory is not empty or other error, try to remove and copy again
                    if os.path.exists(dest_path):
                        shutil.rmtree(dest_path)
                    shutil.copytree(source_path, dest_path)
    except Exception as e:
        print(f"Thread {thread_id_suffix}: Error copying project files: {e}", flush=True)
        import traceback
        traceback.print_exc()
        return results_for_this_thread

    try:
        while True:
            try:
                freq_tuple = freq_queue.get_nowait()
                freq_idx = freq_tuple[0]
                freq = freq_tuple[1]
            except queue.Empty:
                break

            print(f"Thread {thread_id_suffix}: Processing frequency: {freq} MHz from the task queue.", flush=True)
            
            # Build the hdfem_ps command
            command = f'"{exe_path}" -n {project_name} -f {freq} -t {tolerance} -m 2'
            
            # 使用 Popen 实现实时流式输出
            process = subprocess.Popen(command, shell=True, cwd=thread_work_dir, 
                                     stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                     text=True, bufsize=1, universal_newlines=True)
            
            # 实时输出 stdout
            stdout_lines = []
            for line in iter(process.stdout.readline, ''):
                if line:
                    stdout_lines.append(line)
                    # 实时输出，添加线程标识
                    print(f"[Thread {thread_id_suffix}][{freq}MHz] {line.rstrip()}", flush=True)
            
            # 实时输出 stderr
            stderr_lines = []
            for line in iter(process.stderr.readline, ''):
                if line:
                    stderr_lines.append(line)
                    # 实时输出错误信息
                    print(f"[Thread {thread_id_suffix}][{freq}MHz][ERROR] {line.rstrip()}", flush=True)
            
            # 等待进程完成
            process.wait()

            if process.returncode != 0:
                print(f"Thread {thread_id_suffix}: Error running hdfem_ps for frequency {freq} MHz (exit code: {process.returncode}).", flush=True)
                if stderr_lines:
                    print(f"Thread {thread_id_suffix}: STDERR: {''.join(stderr_lines)}", flush=True)
                results_for_this_thread.append((freq, None))
                freq_queue.task_done()
                continue

            # Extract and process results
            processed_data = extract_and_process_results(thread_work_dir, project_name, freq)
            results_for_this_thread.append((freq, processed_data))

            # If storing results is enabled, copy the processed data to the results directory
            if store_files:
                freq_result_dir = os.path.join(base_work_dir, result_collection_dir_name, f"freq_{freq_idx}")
                try:
                    os.makedirs(freq_result_dir, exist_ok=True)
                except OSError as e:
                    print(f"Thread {thread_id_suffix}: Error creating result directory {freq_result_dir}: {e}")
                    continue
                
                # Now open the collection list file and copy the files
                collection_list_file_path = os.path.join(base_work_dir, result_collection_filename)
                file_list = []
                if not os.path.isfile(collection_list_file_path):
                    print(f"Thread {thread_id_suffix}: Warning: Collection list file {collection_list_file_path} not found.")
                else:
                    with open(collection_list_file_path, 'r') as f:
                        file_list = [line.strip() for line in f if line.strip()]
                
                # Copy files listed in the collection list file
                for item in file_list:
                    source_file_path = os.path.join(thread_work_dir, item)
                    if not os.path.isfile(source_file_path):
                        print(f"Thread {thread_id_suffix}: Warning: File {source_file_path} not found, skipping.")
                        continue
                    dest_file_path = os.path.join(freq_result_dir, item)
                    try:
                        shutil.copy2(source_file_path, dest_file_path)
                        #print(f"Thread {thread_id_suffix}: Copied {source_file_path} to {dest_file_path}")
                    except Exception as e:
                        print(f"Thread {thread_id_suffix}: Error copying file {source_file_path} to {dest_file_path}: {e}")

            freq_queue.task_done()

    except Exception as e:
        print(f"Thread {thread_id_suffix}: Exception during processing: {e}", flush=True)
        import traceback
        traceback.print_exc()
    finally:
        # 清理线程工作目录
        if os.path.exists(thread_work_dir):
            try:
                shutil.rmtree(thread_work_dir)
            except Exception as e:
                print(f"Thread {thread_id_suffix}: Warning: Failed to remove thread work directory {thread_work_dir}: {e}", flush=True)
            
    return results_for_this_thread

def create_default_collection_list_file(prj_name, work_dir):
    default_list = [
        f"{prj_name}.spar",
        f"{prj_name}.tri",
        f"{prj_name}.curJ",
        f"{prj_name}.curM",
        f"{prj_name}.stat",
        f"{prj_name}.stat2",
        f"memory.dat",
        f"convergence.dat",
        f"factorization.memories"
    ]
    file_path = os.path.join(work_dir, result_collection_filename)
    with open(file_path, 'w') as f:
        for item in default_list:
            f.write(item+'\n')
    print(f'A default parameter file {result_collection_filename} is generated.')

def parse_parameters_file(filename):
    """
    Parse parameters.txt file and extract parameter names and values.
    
    Args:
        filename (str): Path to the parameters file
        
    Returns:
        dict: Dictionary with parameter names as keys and their values as values
    """
    parameters = {}
    
    with open(filename, 'r') as file:
        for line in file:
            line = line.strip()
            if line and '=' in line:
                # Split on first equals sign
                parts = line.split('=', 1)
                if len(parts) == 2:
                    param_name = parts[0].strip()
                    # Extract value before any bracket or comment
                    param_value = parts[1].strip().split('[')[0].strip()
                    parameters[param_name] = param_value
    
    return parameters

def main():
    parser = argparse.ArgumentParser(description='Multithreaded frequency sweep driver for hdfem_ps using a queue.')
    parser.add_argument('-e', '--exe', type=str, required=True, help='Absolute path to the hdfem_ps executable.')
    parser.add_argument('--start-freq', type=float, default=1000, help='Start frequency in MHz (default: 1000)')
    parser.add_argument('--end-freq', type=float, default=12000, help='End frequency in MHz (default: 12000)')
    parser.add_argument('-s', '--step', type=float, default=100, help='Frequency step in MHz (default: 100)')
    parser.add_argument('-p', '--project-name', type=str, required=True, help='Project name')
    parser.add_argument('-t', '--tolerance', type=str, required=True, 
                        help='Solver convergence criteria')
    parser.add_argument('-w', '--work-dir', type=str, default='.', 
                        help='Working directory (default: current directory)')
    parser.add_argument('-d', '--display-freq', action='store_true', required=False, 
                        help='Display discrete frequency points to simulate.')
    parser.add_argument('--store-results', action='store_true', default=False, required=False, 
                        help=f"""Store each frequency results under the directory - {result_collection_dir_name} 
                        This is useful for fields visualization and far field computation. 
                        A parameter file is required or a default one can be generated automatically.""")
    parser.add_argument('--num-threads', type=int, default=os.cpu_count(), 
                        help='Number of parallel threads to use (default: number of CPU cores)')

    args = parser.parse_args()

    exe_path = args.exe
    start_freq = args.start_freq
    end_freq = args.end_freq
    step = args.step
    project_name = args.project_name
    tolerance = args.tolerance
    work_dir = os.path.abspath(args.work_dir)
    is_display_freq_pts = args.display_freq
    num_threads = args.num_threads
    store_files = args.store_results

    # Validation
    if start_freq <= 0 or end_freq <= 0 or step <= 0:
        sys.exit("Error: Frequency values must be positive.")
    if end_freq < start_freq:
        sys.exit("Error: End frequency must be greater than or equal to start frequency.")
    if num_threads <= 0:
        sys.exit(f"Error: Number of threads ({num_threads}) must be positive.")
    else:
        if num_threads > os.cpu_count():
            print("Warning: Number of threads exceeds maximum allowed thread count.")
            num_threads = os.cpu_count()/2+1
        print(f"Info: Number of threads is now set to {num_threads}.", flush=True)

    if not os.path.isdir(work_dir):
        sys.exit(f"Error: Working directory {work_dir} does not exist.")
    
    parameters_path = os.path.join(work_dir, 'parameters')
    if not os.path.isfile(parameters_path):
        sys.exit(f"Error: Parameters file {parameters_path} does not exist in the working directory.")
    parameters = parse_parameters_file(parameters_path)
    if "collectResults" not in parameters or parameters["collectResults"].lower() != "yes":
        sys.exit("Error: collectResults parameter in parameters file must be set to YES to run frequency sweep.")
        
    # Generate frequency points
    freq_pts_list = np.arange(start_freq, end_freq + step / 2, step)
    if freq_pts_list.size > 0 and freq_pts_list[-1] > end_freq:
        if not np.isclose(freq_pts_list[-1], end_freq) and freq_pts_list[-1] > end_freq:
            freq_pts_list = freq_pts_list[:-1]

    if freq_pts_list.size == 0 or (not np.isclose(freq_pts_list[-1], end_freq) and freq_pts_list[-1] < end_freq):
        if freq_pts_list.size > 0 and np.isclose(freq_pts_list[-1], end_freq):
            freq_pts_list[-1] = end_freq
        else:
            freq_pts_list = np.append(freq_pts_list, end_freq)
    
    freq_pts_list = np.unique(freq_pts_list)

    if len(freq_pts_list) == 0:
        sys.exit("No frequency points to simulate.")

    if len(freq_pts_list) > issue_warning_if_freq_pts_greater_than:
        print(f"Warning: Excessive frequency points ({len(freq_pts_list)}) to simulate. This might take a long time.")
        print("Simulations will start in five seconds. Press Ctrl+C to cancel.")
        try:
            time.sleep(5)
        except KeyboardInterrupt:
            sys.exit("Simulation cancelled by user.")

    if is_display_freq_pts:
        print("List of linear discrete frequency points to simulate: ([MHz])")
        print(freq_pts_list)
        sys.exit(0)
    
    if store_files:
        collection_list_file_path = os.path.join(work_dir, result_collection_filename)
        if not os.path.isfile(collection_list_file_path):
            print(f"""Warning: You enabled --store-results but a collection list parameter file is missing, creating a default one...""")
            create_default_collection_list_file(project_name, work_dir)
        result_files_dir = os.path.join(work_dir, result_collection_dir_name)
        if os.path.isdir(result_files_dir):
            print(f"Warning: An existing {result_collection_dir_name} directory already exists. Removing it to start a new run...")
            try:
                shutil.rmtree(result_files_dir)
                print(f"Removed existing {result_collection_dir_name} directory.")
            except OSError as e:
                sys.exit(f"Error: Could not remove existing result directory {result_collection_dir_name}: {e}")
        
        try:
            os.makedirs(result_files_dir)
            print(f"Created result directory: {result_collection_dir_name}")
        except OSError as e:
            sys.exit(f"Error: Could not create result directory {result_collection_dir_name}: {e}")

    # Remove existing sweep file
    output_file_path = os.path.join(work_dir, f"{project_name}_sweep.spar")
    if os.path.exists(output_file_path):
        os.remove(output_file_path)
        print(f"Removed existing output file: {output_file_path}")

    # Create and populate the frequency queue
    frequency_task_queue = queue.Queue()
    freq_idx=0
    for freq_point in freq_pts_list:
        freq_idx+=1
        frequency_task_queue.put((freq_idx, freq_point))

    all_results = []
    start_time = time.time()
    total_freq_points = len(freq_pts_list)
    
    # Ensure num_threads does not exceed the number of frequency points
    actual_num_threads = min(num_threads, len(freq_pts_list))
    if actual_num_threads <= 0:
        actual_num_threads = 1
    if actual_num_threads < num_threads:
        print(f"Warning: Number of threads ({num_threads}) is more than number of frequencies ({total_freq_points}). Using {actual_num_threads} threads effectively.", flush=True)

    print(f"Starting frequency sweep with {actual_num_threads} worker threads and a queue for {total_freq_points} points...", flush=True)
    print(f"Progress: 0/{total_freq_points} frequencies completed (0.0%)", flush=True)

    # 用于跟踪进度的锁和计数器
    progress_lock = threading.Lock()
    completed_count = [0]  # 使用列表以便在闭包中修改
    
    def worker_with_progress(*args, **kwargs):
        """包装 worker 函数，添加进度跟踪"""
        results = worker_thread_process_from_queue(*args, **kwargs)
        # 更新进度
        with progress_lock:
            completed_count[0] += len([r for r in results if r[1] is not None])
            progress = completed_count[0]
            percentage = (progress / total_freq_points) * 100
            print(f"Progress: {progress}/{total_freq_points} frequencies completed ({percentage:.1f}%)", flush=True)
        return results
    
    with ThreadPoolExecutor(max_workers=actual_num_threads) as executor:
        futures = []
        for i in range(actual_num_threads):
            future = executor.submit(worker_with_progress, 
                                   frequency_task_queue, 
                                   str(i), 
                                   exe_path, 
                                   project_name, 
                                   tolerance,
                                   work_dir,
                                   store_files)
            futures.append(future)
        
        for future in futures:
            try:
                results_from_one_thread = future.result()
                if results_from_one_thread:
                    all_results.extend(results_from_one_thread)
            except Exception as exc:
                print(f"A worker thread's future resulted in an exception: {exc}", flush=True)

    end_time = time.time()
    print(f"All simulation tasks processed in {end_time - start_time:.2f} seconds.", flush=True)

    # Sort results by frequency and write to output file
    successful_results = [res for res in all_results if res[1] is not None]
    successful_results.sort(key=lambda x: x[0])

    if successful_results:
        with open(output_file_path, 'w') as f_out:
            for _freq, data_line in successful_results:
                f_out.write(data_line + '\n')
        print(f"Aggregated results from {len(successful_results)} successful simulations written to {output_file_path}")
    else:
        print("No results were successfully processed to write to the output file.")
        
    if len(successful_results) < len(freq_pts_list):
        print(f"Warning: {len(freq_pts_list) - len(successful_results)} simulations may have failed or produced no data.")

    print("Linear discrete frequency sweep is completed.", flush=True)

if __name__ == '__main__':
    main()
