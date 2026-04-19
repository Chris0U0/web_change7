'''
    This script plots s-parameter data, it can also be used for plotting space delimited data file.

    Author: Wei Wang 

    Note:   
    1) np.genfromtxt dtype=None will let NumPy automatically identify the data type.
'''
import matplotlib.pyplot as plt
import numpy as np
import matplotlib as mpl

ref_data = np.genfromtxt('patch_sweep.spar', delimiter=' ', dtype=None)
# 
ref_freqs = ref_data[:, 0]
ref_smag = ref_data[:, 1]
ref_sarg = ref_data[:, 2]


fig, ax = plt.subplots()
ax.plot(ref_freqs/1000, 20*np.log10(ref_smag), '-d', label='Reference')
ax.set_xlabel('Frequency [GHz]')
ax.set_ylabel('$|s_{11}|$ [dB]')
ax.set_title('s parameter sweep results')
ax.axis([0, 20, -50, 10])
ax.grid(True)
ax.legend(frameon=False)

#plt.savefig("s11.pdf", format='pdf', bbox_inches='tight')
plt.show()