import argparse

'''
	dx=0.014
	dy=0.014

	The patch array structure looks like:

    Y
    ^
	|
	| 30  31  32  33  34  35
	| 24  25  26  27  28  29
	| 18  19  20  21  22  23
	| 12  13  14  15  16  17
	| 6   7   8   9   10  11
	| 0   1   2   3   4   5
	--------------------------> X

	Block  --->  Domain
	0			 7-10, 13-16, 19-22, 25-28
	1->3			 0
	2->1			 5
	3->4			 30
	4->2			 35
	5->8			 6,12,18,24
	6->5			 1-4
	7->6			 11 17 23 29
	8->7			 31-34
'''

def find_neighbors(domain_id, Nx, Ny) -> dict:
	pos_x = domain_id%Nx
	pos_y = int(domain_id/Nx)

	if pos_y == 0:
		if pos_x == 0:
			return {
				'neighbors': [domain_id+1, domain_id+Nx],
				'block_id': 3
			}
		elif pos_x == Nx-1:
			return {
				'neighbors': [domain_id-1, domain_id+Nx],
				'block_id': 1
			}
		else:
			return {
				'neighbors': [domain_id-1, domain_id+Nx, domain_id+1],
				'block_id': 5
			}
	elif pos_y == Ny-1:
		if pos_x == 0:
			return {
				'neighbors': [domain_id-Nx, domain_id+1],
				'block_id': 4
			}
		elif pos_x == Nx-1:
			return {
				'neighbors': [domain_id-1, domain_id-Nx],
				'block_id': 2
			}
		else:
			return {
				'neighbors': [domain_id-1, domain_id-Nx, domain_id+1],
				'block_id': 7
			}
	else:
		if pos_x == 0:
			return {
				'neighbors': [domain_id-Nx, domain_id+1, domain_id+Nx],
				'block_id': 8
			}
		elif pos_x == Nx-1:
			return {
				'neighbors': [domain_id-1, domain_id-Nx, domain_id+Nx],
				'block_id': 6
			}
		else:
			return {
				'neighbors': [domain_id-1, domain_id+1, domain_id-Nx, domain_id+Nx],
				'block_id': 0
			}


'''
	nx, ny: actual array size without boundary region
'''
def get_block_id(domain_id, Nx, Ny, air_layers):
	base_block_id = find_neighbors(domain_id, Nx, Ny)['block_id']
	pos_x = domain_id % Nx
	pos_y = int(domain_id / Nx)
	layer_distance = min(pos_x, pos_y, Nx - 1 - pos_x, Ny - 1 - pos_y)

	if layer_distance == 0:
		return base_block_id
	if layer_distance < air_layers:
		return 9
	return 0


def make_domain_file(prj_name, nx, ny, dx, dy, air_layers):
	Nx = nx + 2 * air_layers
	Ny = ny + 2 * air_layers

	file_name = prj_name + ".domain"

	domain_info = {}
	max_block_id = -1

	for idx_y in range(Ny):
		for idx_x in range(Nx):
			domain_id = idx_y*Nx + idx_x
			res_dict = find_neighbors(domain_id, Nx, Ny)
			neighbors = res_dict['neighbors']
			block_id = get_block_id(domain_id, Nx, Ny, air_layers)
			x_coord = idx_x * dx
			y_coord = idx_y * dy
			voltage = 0.0
			if block_id > max_block_id:
				max_block_id = block_id
			if block_id == 0:
				voltage = 1.0
			domain_info[domain_id] = {
				'block_id': block_id,
				'x_coord': round(x_coord, 6),
				'y_coord': round(y_coord, 6),
				'neighbors': neighbors,
				'voltage': voltage
			}

	tot_domains = Nx*Ny
	
	with open(file_name, 'w') as f:
		line = str(tot_domains) + '\n'
		f.write(line)
		for domain_id in range(tot_domains):
			domain_dict = domain_info[domain_id]
			block_id = domain_dict['block_id']
			x_coord = domain_dict['x_coord']
			y_coord = domain_dict['y_coord']
			voltage = domain_dict['voltage']
			line = str(domain_id) + " " + str(block_id) + " " + str(voltage) + " 0.0 " + \
				str(x_coord) + " " + str(y_coord) + " 0.0 " + " 0.0 0.0 0.0 0 0 0\n"
			f.write(line)

		line = "FETI 2nd RWG pMuS useT E&H noxvtr\n"
		f.write(line)
		for block_id in range(max_block_id+1):
			line = str(block_id) + " DIR FLY\n"
			f.write(line)

		for domain_id in range(tot_domains):
			neighbors = domain_info[domain_id]['neighbors']
			neighbors_cnt = len(neighbors)
			line = str(domain_id) + " " + str(neighbors_cnt) + "\n" + "       " + \
				' '.join([str(x) for x in neighbors]) + '\n'
			f.write(line)

	f.close()

def main():
	parser = argparse.ArgumentParser(description='Write a domain file for the patch array.')

	parser.add_argument('-p', '--project-name', type=str, required=True, help='Project name')
	parser.add_argument('-x', '--size-x', type=int, required=True, help='Number of antenna element in x-direction')
	parser.add_argument('-y', '--size-y', type=int, required=True, help='Number of antenna element in y-direction')
	parser.add_argument('--delta-x', type=float, required=True, help='Distance between element in x-direction')	
	parser.add_argument('--delta-y', type=float, required=True, help='Distance between element in y-direction')	
	parser.add_argument('-k', '--air-layers', type=int, required=True, help='Number of air layers, must be 1 or 2')

	args = parser.parse_args()
	name = args.project_name
	nx = args.size_x
	ny = args.size_y
	dx = args.delta_x
	dy = args.delta_y
	air_layers = args.air_layers

	if air_layers not in (1, 2):
		raise ValueError("air_layers must be 1 or 2")

	make_domain_file(name, nx, ny, dx, dy, air_layers)

if __name__ == "__main__":
	main()
