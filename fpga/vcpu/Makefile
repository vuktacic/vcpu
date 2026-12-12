TOP    = tang_vcpu
DEVICE = GW2AR-LV18QN88C8/I7
FAMILY = GW2A-18C
BUILD  = ../../runs/tang-nano-20k
PROGRAM ?= ../../assembly/add.asm
ASSEMBLED ?=
EXPECT  ?=
SIM_ARGS ?=
STEP_MODE ?= 0
PYTHON  ?= python3
TOOL    = ../../tools/vcpu.py
RTL     = tang_vcpu.v uart_input.v uart_status.v $(wildcard ../../src/*.v)

ifeq ($(STEP_MODE),1)
STEP_STATE = hierarchy -top $(TOP); proc; flatten; cd $(TOP); connect -set cpu_state cpu.fsm_inst.state; cd ..;
# Avoid hold failures on the distributed RAM read path with the stepped clock.
STEP_SYNTH = -nolutram
endif

.PHONY: all prog sim FORCE
all: $(BUILD)/$(TOP).fs

ifneq ($(ASSEMBLED),)
$(BUILD)/program.hex: $(ASSEMBLED)
	mkdir -p $(BUILD)
	cp "$<" "$@"
else
$(BUILD)/program.hex: $(PROGRAM) $(TOOL) FORCE
	mkdir -p $(BUILD)
	$(PYTHON) $(TOOL) assemble "$(PROGRAM)" -o $@
endif

$(BUILD)/step-mode: FORCE
	mkdir -p $(BUILD)
	@if ! test -f "$@" || ! grep -qx "$(STEP_MODE)" "$@"; then printf '%s\n' "$(STEP_MODE)" > "$@"; fi

$(BUILD)/$(TOP).json: $(RTL) $(BUILD)/program.hex $(BUILD)/step-mode Makefile
	cd $(BUILD) && yosys -q -p "read_verilog -sv $(abspath $(RTL)); chparam -set STEP_MODE $(STEP_MODE) $(TOP); $(STEP_STATE) synth_gowin $(STEP_SYNTH) -top $(TOP) -json $(TOP).json"

$(BUILD)/tang_vcpu.cst: ../blink/blink.cst uart.cst
	mkdir -p $(BUILD)
	cat ../blink/blink.cst > $@
	printf '\n' >> $@
	cat uart.cst >> $@

$(BUILD)/$(TOP)_pnr.json: $(BUILD)/$(TOP).json $(BUILD)/tang_vcpu.cst
	nextpnr-himbaechel --json $< --write $@ --device $(DEVICE) --freq 27 \
	  --vopt family=$(FAMILY) --vopt cst=$(BUILD)/tang_vcpu.cst

$(BUILD)/$(TOP).fs: $(BUILD)/$(TOP)_pnr.json
	gowin_pack -d $(FAMILY) -o $@ $<

prog: $(BUILD)/$(TOP).fs
	openFPGALoader -b tangnano20k -m $<

$(BUILD)/demo_tb: demo_tb.v $(RTL) $(BUILD)/step-mode
	mkdir -p $(BUILD)
	iverilog -g2012 -s demo_tb -Pdemo_tb.STEP_MODE=$(STEP_MODE) -o $@ demo_tb.v $(RTL)

sim: $(BUILD)/demo_tb $(BUILD)/program.hex
	cd $(BUILD) && vvp ./demo_tb $(if $(EXPECT),+expect=$(EXPECT)) $(SIM_ARGS)
